#!/usr/bin/env python3
"""
ge_harvest.py — Gemini Enterprise & NotebookLM Enterprise Server-Side eDiscovery Harvester

Discovers Gemini Enterprise user sessions and file uploads from Cloud Logging
(discoveryengine.googleapis.com%2Fgemini_enterprise_user_activity and
discoveryengine.googleapis.com%2Fnotebooklm_enterprise_user_activity), mints
per-user Workforce Identity Federation STS tokens via the 'ediscovery-archiver'
OIDC provider signed by Google Cloud KMS (asymmetricSign RSA_SIGN_PKCS1_2048_SHA256
— zero private keys on disk), fetches full untruncated session transcripts
(GetSession?includeAnswerDetails=true), downloads all USER_PROVIDED and
AI_GENERATED files via the :downloadFile endpoint, archives transcripts and
binaries to Cloud Storage, and loads structured reporting rows into BigQuery.

Supports both:
  - Real-time event-driven execution on Cloud Run (via harvest_single_event)
  - Batch CLI / sweep execution (python3 ge_harvest.py --hours=168)
"""

import argparse
import base64
import datetime
import hashlib
import html
import json
import os
import random
import re
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

_BQ_MERGE_LOCK = threading.Lock()

PROJECT_ID = os.environ.get("GCP_PROJECT_ID", "")
PROJECT_NUMBER = os.environ.get("GCP_PROJECT_NUMBER", "")
WORKFORCE_POOL_ID = os.environ.get("WORKFORCE_POOL_ID", "")
PROVIDER_ID = os.environ.get("ARCHIVER_PROVIDER_ID", "ediscovery-archiver")
CLIENT_ID = os.environ.get("ARCHIVER_CLIENT_ID", "ediscovery-archiver")

KMS_LOCATION = os.environ.get("KMS_LOCATION", "us-central1")
KMS_KEYRING = os.environ.get("KMS_KEYRING", "ge-ediscovery-kr")
KMS_KEY = os.environ.get("KMS_KEY", "ediscovery-archiver-jwt-key")
KMS_KEY_VERSION = os.environ.get("KMS_KEY_VERSION", "1")
KMS_KEY_ID = os.environ.get("KMS_KEY_ID", "archiver-kms-key-1")

BQ_DATASET = os.environ.get("BQ_DATASET", "ge_ediscovery")
BQ_TABLE = os.environ.get("BQ_TABLE", "conversation_turns")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

DISCOVERY_ENGINE_HOSTS: dict[str, str] = {
    "global": "discoveryengine.googleapis.com",
    "us": "us-discoveryengine.googleapis.com",
    "eu": "eu-discoveryengine.googleapis.com",
}

SESSION_RESOURCE_RE = re.compile(
    r"^projects/([a-z0-9-]+|\d+)/locations/(global|us|eu)/collections/[A-Za-z0-9_-]+/engines/([A-Za-z0-9_-]{1,128})/sessions/([A-Za-z0-9_-]{1,128})$"
)
AGENT_RESOURCE_RE = re.compile(
    r"^projects/([a-z0-9-]+|\d+)/locations/(global|us|eu)/collections/([A-Za-z0-9_-]{1,128})/engines/([A-Za-z0-9_-]{1,128})/assistants/([A-Za-z0-9_-]{1,128})/agents/([A-Za-z0-9_-]{1,128})$"
)
NOTEBOOK_RESOURCE_RE = re.compile(
    r"^projects/([a-z0-9-]+|\d+)/locations/(global|us|eu)/notebooks/([A-Za-z0-9_-]{1,128})$"
)
NOTEBOOK_CHILD_RESOURCE_RE = re.compile(
    r"^projects/([a-z0-9-]+|\d+)/locations/(global|us|eu)/notebooks/([A-Za-z0-9_-]{1,128})/(sources|audioOverviews|artifacts|notes)/([A-Za-z0-9_-]{1,128})$"
)

AGENT_LIFECYCLE_USER_ACTIVITY_METHODS = frozenset({
    "CreateAgent",
    "UpdateAgent",
    "DeleteAgent",
})
AGENT_LIFECYCLE_AUDIT_METHOD_SUFFIXES = (
    ".AgentService.CreateAgent",
    ".AgentService.UpdateAgent",
    ".AgentService.DeleteAgent",
    ".AgentService.DeployLowCodeAgent",
    ".AgentService.CreateAgentRevision",
)
# Explicit two-field updateMask preserves sibling observabilityConfig fields such as artifactGcsBucket.
AGENT_OBSERVABILITY_UPDATE_MASK = (
    "observability_config.observability_enabled,"
    "observability_config.sensitive_logging_enabled"
)


def get_discovery_engine_host(loc: str) -> str:
    """Maps a validated location ('global', 'us', 'eu') to a static Discovery Engine hostname (mitigates SSRF C1)."""
    host = DISCOVERY_ENGINE_HOSTS.get(loc)
    if not host:
        raise ValueError(f"Invalid or unsupported Discovery Engine location: {loc!r}")
    return host

SSL_CTX = (
    ssl.create_default_context(cafile="/etc/ssl/cert.pem")
    if os.path.exists("/etc/ssl/cert.pem")
    else ssl.create_default_context()
)

_STS_TOKEN_CACHE: dict[str, tuple[str, float]] = {}
_GCP_TOKEN_CACHE: dict[str, tuple[str, float]] = {}
_ACL_IDP_TYPE_CACHE: dict[tuple[str, str], tuple[str, float]] = {}
_ACL_CACHE_LOCK = threading.Lock()


def get_bucket_name(project_id: str) -> str:
    return os.environ.get("GCS_BUCKET_NAME") or f"{project_id}-ge-ediscovery"


def get_issuer_uri(project_id: str) -> str:
    return os.environ.get("ARCHIVER_ISSUER_URI") or f"https://ediscovery.{project_id}.internal"


def b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def get_gcp_access_token() -> str:
    """
    Obtains a Google Cloud OAuth2 access token for the Harvester's own identity:
      1. Checks the Cloud Run / GCE Metadata Server first (zero subprocess overhead).
      2. Falls back to `gcloud auth print-access-token` when running locally.
    """
    now = time.time()
    cached = _GCP_TOKEN_CACHE.get("default")
    if cached and cached[1] > now + 60:
        return cached[0]

    meta_url = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token"
    req = urllib.request.Request(meta_url, headers={"Metadata-Flavor": "Google"})
    try:
        with urllib.request.urlopen(req, timeout=2) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            token = data["access_token"]
            expires_in = float(data.get("expires_in", 300))
            _GCP_TOKEN_CACHE["default"] = (token, now + expires_in)
            return token
    except Exception:
        pass

    token = subprocess.check_output(["gcloud", "auth", "print-access-token"]).decode("utf-8").strip()
    _GCP_TOKEN_CACHE["default"] = (token, now + 300)
    return token


_CRC32C_TABLE: tuple[int, ...] = tuple(
    (
        lambda b: (
            lambda c: [
                c := ((c >> 1) ^ 0x82F63B78) if (c & 1) else (c >> 1)
                for _ in range(8)
            ][-1]
        )(b)
    )(i)
    for i in range(256)
)


def compute_crc32c_base64(data: bytes) -> str:
    """Computes RFC 3720 CRC32C (Castagnoli) using hardware google_crc32c or 256-entry lookup table."""
    try:
        import google_crc32c  # type: ignore
        return base64.b64encode(google_crc32c.value(data).to_bytes(4, "big")).decode("ascii")
    except Exception:
        pass
    tbl = _CRC32C_TABLE
    crc = 0xFFFFFFFF
    for b in data:
        crc = tbl[(crc ^ b) & 0xFF] ^ (crc >> 8)
    crc ^= 0xFFFFFFFF
    return base64.b64encode(struct.pack(">I", crc)).decode("ascii")


def detect_mime_and_extension(mime_type: str, data: bytes, file_name: str = "") -> tuple[str, str]:
    """
    Resolves the canonical (mime_type, extension) from declared MIME type, filename,
    and binary magic bytes. Upgrades generic 'application/octet-stream' payloads
    using magic-byte inspection.
    """
    mime = (mime_type or "").lower().split(";")[0].strip()
    ext_map = {
        "image/png": ".png",
        "image/jpeg": ".jpg",
        "image/webp": ".webp",
        "image/gif": ".gif",
        "application/pdf": ".pdf",
        "audio/wav": ".wav",
        "audio/x-wav": ".wav",
        "audio/mpeg": ".mp3",
        "audio/mp3": ".mp3",
        "video/mp4": ".mp4",
        "text/html": ".html",
        "text/plain": ".txt",
        "text/csv": ".csv",
        "text/markdown": ".md",
        "application/json": ".json",
        "application/zip": ".zip",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    }

    magic_mime = ""
    magic_ext = ""
    if data:
        if data.startswith(b"%PDF-"):
            magic_mime, magic_ext = "application/pdf", ".pdf"
        elif data.startswith(b"\x89PNG\r\n\x1a\n"):
            magic_mime, magic_ext = "image/png", ".png"
        elif data.startswith(b"\xff\xd8\xff"):
            magic_mime, magic_ext = "image/jpeg", ".jpg"
        elif len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            magic_mime, magic_ext = "image/webp", ".webp"
        elif len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WAVE":
            magic_mime, magic_ext = "audio/wav", ".wav"
        elif data.startswith((b"GIF87a", b"GIF89a")):
            magic_mime, magic_ext = "image/gif", ".gif"
        elif data.startswith(b"ID3") or data[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
            magic_mime, magic_ext = "audio/mpeg", ".mp3"
        elif len(data) >= 12 and data[4:8] == b"ftyp":
            magic_mime, magic_ext = "video/mp4", ".mp4"
        elif data.startswith(b"PK\x03\x04"):
            header_window = data[:4096]
            if b"word/" in header_window:
                magic_mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                magic_ext = ".docx"
            elif b"xl/" in header_window:
                magic_mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                magic_ext = ".xlsx"
            elif b"ppt/" in header_window:
                magic_mime = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
                magic_ext = ".pptx"
            else:
                magic_mime, magic_ext = "application/zip", ".zip"
        elif data.lstrip()[:15].lower().startswith((b"<!doctype html", b"<html")):
            magic_mime, magic_ext = "text/html", ".html"

    if not mime or mime == "application/octet-stream":
        if magic_mime:
            return magic_mime, magic_ext
        if file_name:
            _, fn_ext = os.path.splitext(file_name.lower())
            rev_map = {v: k for k, v in ext_map.items()}
            if fn_ext in rev_map:
                return rev_map[fn_ext], fn_ext

    if mime in ext_map:
        return mime, ext_map[mime]
    if magic_ext:
        return magic_mime or mime or "application/octet-stream", magic_ext
    return mime or "application/octet-stream", ".bin"


def guess_extension(mime_type: str, data: bytes) -> str:
    _, ext = detect_mime_and_extension(mime_type, data)
    return ext


def sanitize_filename(name: str) -> str:
    base = os.path.basename(name or "artifact")
    return re.sub(r"[^A-Za-z0-9._-]", "_", base)


def sign_jwt_with_kms(signing_input: str, project_id: str) -> bytes:
    """
    Signs an ASCII JWT signing_input (header.payload) using Google Cloud KMS
    asymmetricSign REST API (RSA_SIGN_PKCS1_2048_SHA256).
    Never exposes or stores a private key on disk or in memory.
    """
    digest_bytes = hashlib.sha256(signing_input.encode("ascii")).digest()
    digest_b64 = base64.b64encode(digest_bytes).decode("ascii")
    kms_url = (
        f"https://cloudkms.googleapis.com/v1/projects/{project_id}"
        f"/locations/{KMS_LOCATION}/keyRings/{KMS_KEYRING}"
        f"/cryptoKeys/{KMS_KEY}/cryptoKeyVersions/{KMS_KEY_VERSION}:asymmetricSign"
    )
    gcp_token = get_gcp_access_token()
    body = json.dumps({"digest": {"sha256": digest_b64}}).encode("utf-8")
    req = urllib.request.Request(
        kms_url,
        data=body,
        headers={
            "Authorization": f"Bearer {gcp_token}",
            "Content-Type": "application/json",
            "X-Goog-User-Project": project_id,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, context=SSL_CTX) as resp:
        resp_data = json.loads(resp.read().decode("utf-8"))
        return base64.b64decode(resp_data["signature"])


def _validate_sts_subject_policy(subject: str) -> None:
    """
    Enforces subject denylist (`ARCHIVER_DENIED_SUBJECTS`) and optional domain allowlist
    (`ARCHIVER_ALLOWED_SUBJECT_DOMAINS`) prior to Cloud KMS JWT signing (mitigates ED-1).
    """
    sub_lower = subject.strip().lower()
    denied_raw = os.environ.get("ARCHIVER_DENIED_SUBJECTS", "")
    denied_set = {s.strip().lower() for s in denied_raw.split(",") if s.strip()}
    if sub_lower in denied_set:
        raise PermissionError(f"WIF subject '{subject}' is blocked by ARCHIVER_DENIED_SUBJECTS")

    allowed_domains_raw = os.environ.get("ARCHIVER_ALLOWED_SUBJECT_DOMAINS", "")
    allowed_domains = {d.strip().lower().lstrip("@") for d in allowed_domains_raw.split(",") if d.strip()}
    if allowed_domains:
        if "@" in sub_lower:
            domain = sub_lower.rsplit("@", 1)[1]
            if domain not in allowed_domains:
                raise PermissionError(
                    f"WIF subject domain '{domain}' is not in ARCHIVER_ALLOWED_SUBJECT_DOMAINS"
                )
        elif os.environ.get("ARCHIVER_REQUIRE_EMAIL_SUBJECT", "false").lower() == "true":
            raise PermissionError(
                f"Non-email WIF subject '{subject}' rejected because ARCHIVER_REQUIRE_EMAIL_SUBJECT=true"
            )


def mint_sts_token(subject: str, project_id: str, workforce_pool_id: str) -> str:
    """
    Mints an OAuth2 access token for the given WIF subject via STS token exchange
    backed exclusively by Google Cloud KMS asymmetricSign (zero private keys on disk).
    Enforces subject denylist/domain policy and attaches an IAM Credential Access Boundary
    scoping the minted token strictly to Discovery Engine in `project_id` (mitigates ED-1).
    """
    if "/subject/" in subject:
        subject = subject.split("/subject/", 1)[1].strip()
    if not subject or len(subject) > 256 or subject.endswith(".gserviceaccount.com"):
        raise ValueError("Invalid WIF subject for STS token exchange")
    _validate_sts_subject_policy(subject)

    cache_key = f"{project_id}:{workforce_pool_id}:{subject}"
    now = int(time.time())
    cached = _STS_TOKEN_CACHE.get(cache_key)
    if cached and cached[1] > now + 60:
        return cached[0]

    header = {"alg": "RS256", "typ": "JWT", "kid": KMS_KEY_ID}
    payload = {
        "iss": get_issuer_uri(project_id),
        "sub": subject,
        "aud": CLIENT_ID,
        "purpose": "ediscovery_harvest",
        "iat": now - 60,
        "exp": now + 900,
    }
    signing_input = (
        f"{b64url_encode(json.dumps(header).encode('utf-8'))}."
        f"{b64url_encode(json.dumps(payload).encode('utf-8'))}"
    )

    sig = sign_jwt_with_kms(signing_input, project_id)
    jwt_token = f"{signing_input}.{b64url_encode(sig)}"

    sts_options: dict = {"userProject": project_id}
    if os.environ.get("DISABLE_STS_ACCESS_BOUNDARY", "false").lower() != "true":
        sts_options["accessBoundary"] = {
            "accessBoundaryRules": [
                {
                    "availableResource": f"//discoveryengine.googleapis.com/projects/{project_id}",
                    "availablePermissions": ["inRole:roles/discoveryengine.user"],
                }
            ]
        }

    sts_body = urllib.parse.urlencode({
        "grant_type": "urn:ietf:params:oauth:grant-type:token-exchange",
        "audience": f"//iam.googleapis.com/locations/global/workforcePools/{workforce_pool_id}/providers/{PROVIDER_ID}",
        "scope": "https://www.googleapis.com/auth/discoveryengine.readwrite https://www.googleapis.com/auth/discoveryengine.assist.readwrite",
        "requested_token_type": "urn:ietf:params:oauth:token-type:access_token",
        "subject_token": jwt_token,
        "subject_token_type": "urn:ietf:params:oauth:token-type:id_token",
        "options": json.dumps(sts_options),
    }).encode("utf-8")

    req = urllib.request.Request(
        "https://sts.googleapis.com/v1/token",
        data=sts_body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    with urllib.request.urlopen(req, context=SSL_CTX) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        token = data["access_token"]
        expires_in = min(float(data.get("expires_in", 900)), 900.0)
        _STS_TOKEN_CACHE[cache_key] = (token, now + expires_in)
        return token


def read_cloud_logging_entries(
    project_id: str,
    log_filter: str,
    page_size: int = 500,
    max_entries: int = int(os.environ.get("CLOUD_LOGGING_MAX_ENTRIES", "100000")),
) -> list[dict]:
    """Reads log entries via the Cloud Logging REST API (`entries:list`) with full `nextPageToken` pagination."""
    gcp_token = get_gcp_access_token()
    url = "https://logging.googleapis.com/v2/entries:list"
    entries: list[dict] = []
    page_token = ""

    while True:
        remaining = (max_entries - len(entries)) if max_entries > 0 else page_size
        if max_entries > 0 and remaining <= 0:
            break
        req_payload: dict = {
            "resourceNames": [f"projects/{project_id}"],
            "filter": log_filter,
            "orderBy": "timestamp desc",
            "pageSize": min(page_size, max(1, remaining)),
        }
        if page_token:
            req_payload["pageToken"] = page_token

        req = urllib.request.Request(
            url,
            data=json.dumps(req_payload).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {gcp_token}",
                "Content-Type": "application/json",
                "X-Goog-User-Project": project_id,
            },
            method="POST",
        )
        with urllib.request.urlopen(req, context=SSL_CTX) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        batch = data.get("entries", [])
        entries.extend(batch)
        page_token = data.get("nextPageToken", "")
        if not page_token:
            break

    return entries[:max_entries] if max_entries > 0 else entries


def discover_from_cloud_logging(project_id: str, hours: int = 72, extra_filter: str = "") -> dict[str, dict]:
    """
    Reads discoveryengine.googleapis.com%2Fgemini_enterprise_user_activity logs
    and returns a mapping of session_resource_name -> metadata dict.
    """
    cutoff = (
        datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours)
    ).strftime("%Y-%m-%dT%H:%M:%SZ")

    log_filter = (
        f'logName="projects/{project_id}/logs/discoveryengine.googleapis.com%2Fgemini_enterprise_user_activity" '
        f'AND timestamp>="{cutoff}" '
        f'AND (jsonPayload.logMetadata.methodName="StreamAssist" '
        f'OR jsonPayload.logMetadata.methodName="UploadSessionFile" '
        f'OR jsonPayload.logMetadata.methodName="AddContextFile")'
    )
    if extra_filter:
        log_filter += f" AND ({extra_filter})"
    entries = read_cloud_logging_entries(project_id, log_filter, page_size=500)

    sessions: dict[str, dict] = {}
    for entry in entries:
        jp = entry.get("jsonPayload", {})
        meta = jp.get("logMetadata", {})
        method = meta.get("methodName", "")
        raw_principal = jp.get("userIamPrincipal", "")
        user_principal = "" if raw_principal == "<elided>" else raw_principal
        ts = entry.get("timestamp") or meta.get("timestamp")
        severity = entry.get("severity", "INFO")
        status_code = jp.get("status", {}).get("code", 0)

        if method == "StreamAssist":
            ans_name = jp.get("response", {}).get("answer", {}).get("name", "")
            if "/sessions/" not in ans_name:
                continue
            session_name = ans_name.split("/assistAnswers/")[0]
            answer_id = ans_name.split("/assistAnswers/")[1] if "/assistAnswers/" in ans_name else ""
            model_name = jp.get("response", {}).get("modelInfo", {}).get("model", "")
            agent_disp = jp.get("response", {}).get("agentInfo", {}).get("displayName", "")
            if agent_disp and model_name:
                model_name = f"{agent_disp} ({model_name})"
            elif agent_disp:
                model_name = agent_disp
            agent_name = _extract_agent_name_from_stream_assist(jp, meta)

            info = sessions.setdefault(session_name, {
                "session_name": session_name,
                "user_iam_principal": user_principal,
                "agent_name": agent_name,
                "uploaded_file_ids": set(),
                "logged_file_names": {},
                "turn_models": {},
                "turn_timestamps": {},
                "latest_timestamp": ts,
            })
            if user_principal and not info["user_iam_principal"]:
                info["user_iam_principal"] = user_principal
            if agent_name and not info.get("agent_name"):
                info["agent_name"] = agent_name
            if answer_id:
                if model_name:
                    info["turn_models"][answer_id] = model_name
                if ts:
                    info["turn_timestamps"][answer_id] = ts

        elif method in ("UploadSessionFile", "AddContextFile"):
            session_name = (
                jp.get("response", {}).get("session")
                or jp.get("request", {}).get("name")
                or meta.get("name", "")
            )
            if "/sessions/" not in session_name:
                continue
            file_id = jp.get("response", {}).get("fileId", "")
            file_name = jp.get("response", {}).get("fileName") or jp.get("request", {}).get("fileName") or ""
            if not file_id or severity == "ERROR" or status_code != 0:
                continue
            info = sessions.setdefault(session_name, {
                "session_name": session_name,
                "user_iam_principal": user_principal,
                "uploaded_file_ids": set(),
                "logged_file_names": {},
                "turn_models": {},
                "turn_timestamps": {},
                "latest_timestamp": ts,
            })
            if user_principal and not info["user_iam_principal"]:
                info["user_iam_principal"] = user_principal
            if file_name:
                info["logged_file_names"][file_id] = file_name
            if method == "UploadSessionFile":
                info["uploaded_file_ids"].add(file_id)

    return sessions


_PROJECT_NUMBER_CACHE: dict[str, str] = {}


def _is_allowed_project_segment(proj_seg: str, expected_project_id: str = "") -> bool:
    """
    Verifies that the `projects/<proj_seg>` segment in a Discovery Engine resource name
    belongs to the configured `PROJECT_ID` (either its project ID or its numeric project number).
    Fails closed when `PROJECT_ID` is unset (mitigates C1 / ED-1 cross-project resource injection).
    """
    target_project = (expected_project_id or PROJECT_ID or "").strip()
    if not target_project:
        return False
    allowed = {target_project}
    if PROJECT_NUMBER and target_project == PROJECT_ID:
        allowed.add(PROJECT_NUMBER)
    if proj_seg in allowed:
        return True
    if proj_seg.isdigit():
        cached_num = _PROJECT_NUMBER_CACHE.get(target_project)
        if cached_num is None:
            try:
                gcp_token = get_gcp_access_token()
                req = urllib.request.Request(
                    f"https://cloudresourcemanager.googleapis.com/v1/projects/{target_project}",
                    headers={"Authorization": f"Bearer {gcp_token}"},
                )
                with urllib.request.urlopen(req, context=SSL_CTX, timeout=5) as resp:
                    pdata = json.loads(resp.read().decode("utf-8"))
                    cached_num = str(pdata.get("projectNumber") or "")
            except Exception:
                cached_num = ""
            _PROJECT_NUMBER_CACHE[target_project] = cached_num
        if cached_num and proj_seg == cached_num:
            return True
    return False


def parse_session_resource(session_name: str, expected_project_id: str = "") -> tuple[str, str, str]:
    """
    Validates a full session resource name against SESSION_RESOURCE_RE and pins the
    project segment to PROJECT_ID / PROJECT_NUMBER. Returns (location, engine_id, session_id).
    Prevents SSRF / cross-project path injection via forged logs (C1).
    """
    m = SESSION_RESOURCE_RE.fullmatch((session_name or "").strip())
    if not m:
        raise ValueError(f"Rejected invalid session resource name: {session_name!r}")
    proj, loc, engine_id, session_id = m.group(1), m.group(2), m.group(3), m.group(4)
    target_project = (expected_project_id or PROJECT_ID or "").strip()
    if not _is_allowed_project_segment(proj, target_project):
        raise ValueError(f"Rejected cross-project session resource '{proj}' (expected {target_project!r})")
    return loc, engine_id, session_id


def parse_agent_resource(agent_name: str, expected_project_id: str = "") -> tuple[str, str, str, str, str]:
    """
    Validates a full Discovery Engine Agent resource name against AGENT_RESOURCE_RE and
    pins the project segment to PROJECT_ID / PROJECT_NUMBER.
    Returns (location, collection_id, engine_id, assistant_id, agent_id).
    Prevents SSRF / cross-project path injection via forged logs (C1).
    """
    m = AGENT_RESOURCE_RE.fullmatch((agent_name or "").strip())
    if not m:
        raise ValueError(f"Rejected invalid agent resource name: {agent_name!r}")
    proj, loc, collection_id, engine_id, assistant_id, agent_id = (
        m.group(1),
        m.group(2),
        m.group(3),
        m.group(4),
        m.group(5),
        m.group(6),
    )
    target_project = (expected_project_id or PROJECT_ID or "").strip()
    if not _is_allowed_project_segment(proj, target_project):
        raise ValueError(f"Rejected cross-project agent resource '{proj}' (expected {target_project!r})")
    return loc, collection_id, engine_id, assistant_id, agent_id


def _extract_principal_from_audit_auth(auth_info: dict) -> str:
    """Extracts a clean user email/principal from Cloud Audit Logs authenticationInfo (IAM or WIF)."""
    if not isinstance(auth_info, dict):
        return ""
    email = str(auth_info.get("principalEmail") or "").strip()
    if email and email != "<elided>":
        return email
    subj = str(auth_info.get("principalSubject") or "").strip()
    if "/subject/" in subj:
        extracted = subj.rsplit("/subject/", 1)[1].strip()
        if extracted and extracted != "<elided>":
            return extracted
    return ""


def _extract_agent_name_from_stream_assist(jp: dict, meta: dict) -> str:
    """Extracts a full Discovery Engine Agent resource name from a StreamAssist log entry if present."""
    candidates: list[str] = []
    if isinstance(meta, dict):
        candidates.append(str(meta.get("name") or "").strip())
    resp = jp.get("response") if isinstance(jp.get("response"), dict) else {}
    agent_info = resp.get("agentInfo") if isinstance(resp.get("agentInfo"), dict) else {}
    candidates.append(str(agent_info.get("agent") or "").strip())

    req = jp.get("request") if isinstance(jp.get("request"), dict) else {}
    assistant_name = str(req.get("name") or "").strip()
    agents_spec = req.get("agentsSpec") if isinstance(req.get("agentsSpec"), dict) else {}
    agent_specs = agents_spec.get("agentSpecs") if isinstance(agents_spec.get("agentSpecs"), list) else []
    if assistant_name and "/assistants/" in assistant_name and agent_specs and isinstance(agent_specs[0], dict):
        aid = str(agent_specs[0].get("agentId") or "").strip()
        if aid and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", aid) and aid not in ("app_catalyst_agent", "deep_research"):
            candidates.append(f"{assistant_name.rstrip('/')}/agents/{aid}")

    for cand in candidates:
        if AGENT_RESOURCE_RE.fullmatch(cand):
            return cand
    return ""


def _classify_agent_definition_slug(agent_obj: dict) -> str:
    """Maps a Discovery Engine Agent proto/dict definition oneof to a normalized portal slug."""
    if not isinstance(agent_obj, dict):
        return "custom-agent"
    if "lowCodeAgentDefinition" in agent_obj or "low_code_agent_definition" in agent_obj:
        return "low-code-agent"
    if "agentDesignerAgentDefinition" in agent_obj or "agent_designer_agent_definition" in agent_obj:
        ad_def = agent_obj.get("agentDesignerAgentDefinition") or agent_obj.get("agent_designer_agent_definition") or {}
        if isinstance(ad_def, dict) and ("chatAgentDefinition" in ad_def or "chat_agent_definition" in ad_def):
            return "chat-agent"
        return "agent-designer-agent"
    if "workflowAgentDefinition" in agent_obj or "workflow_agent_definition" in agent_obj:
        return "workflow-agent"
    if "noCodeAgentDefinition" in agent_obj or "no_code_agent_definition" in agent_obj:
        return "no-code-agent"
    if "adkAgentDefinition" in agent_obj or "adk_agent_definition" in agent_obj:
        return "adk-agent"
    if "a2aAgentDefinition" in agent_obj or "a2a_agent_definition" in agent_obj:
        return "a2a-agent"
    if "managedAgentDefinition" in agent_obj or "managed_agent_definition" in agent_obj:
        return "managed-agent"
    if "skillAgentDefinition" in agent_obj or "skill_agent_definition" in agent_obj:
        return "skill-agent"
    if "longRunningAgentDefinition" in agent_obj or "long_running_agent_definition" in agent_obj:
        return "long-running-agent"
    return "custom-agent"


def _is_observability_only_update_mask(update_mask: object) -> bool:
    """Returns True when an UpdateAgent updateMask modifies only observabilityConfig fields."""
    raw_paths: list[str] = []
    if isinstance(update_mask, str):
        raw_paths = [p.strip() for p in update_mask.split(",") if p.strip()]
    elif isinstance(update_mask, dict):
        paths = update_mask.get("paths")
        if isinstance(paths, list):
            raw_paths = [str(p).strip() for p in paths if str(p).strip()]
    elif isinstance(update_mask, list):
        raw_paths = [str(p).strip() for p in update_mask if str(p).strip()]
    if not raw_paths:
        return False
    allowed = {
        "observabilityconfig",
        "observability_config",
        "observabilityconfig.observabilityenabled",
        "observabilityconfig.sensitiveloggingenabled",
        "observability_config.observability_enabled",
        "observability_config.sensitive_logging_enabled",
    }
    return all(p.lower() in allowed for p in raw_paths)


def _is_idempotent_observability_only_update(update_mask: object, req_obj: dict) -> bool:
    """
    Returns True when an UpdateAgent log entry only touches observabilityConfig (including
    Cloud Audit Log entries where Google strips `updateMask` from `protoPayload.request` and
    only records `request.agent.{name, observabilityConfig}` with both flags True).
    """
    if _is_observability_only_update_mask(update_mask):
        return True
    if update_mask:
        return False
    req_agent = req_obj.get("agent") if isinstance(req_obj, dict) else None
    if not isinstance(req_agent, dict):
        return False
    req_obs = req_agent.get("observabilityConfig")
    if not isinstance(req_obs, dict):
        return False
    non_meta_keys = set(req_agent.keys()) - {"name", "observabilityConfig"}
    if non_meta_keys:
        return False
    return req_obs.get("observabilityEnabled") is True and req_obs.get("sensitiveLoggingEnabled") is True


def fetch_agent_details(agent_name: str, token: str, project_id: str) -> dict:
    """Fetches a Discovery Engine Agent resource via validated static host and project pinning."""
    loc, _, _, _, _ = parse_agent_resource(agent_name, project_id)
    host = get_discovery_engine_host(loc)
    url = f"https://{host}/v1alpha/{agent_name}"
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {token}",
            "X-Goog-User-Project": project_id,
        },
    )
    with urllib.request.urlopen(req, context=SSL_CTX, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def patch_agent_observability_config(
    agent_name: str,
    agent_obj: dict,
    token: str,
    project_id: str,
) -> dict:
    """Enables observabilityEnabled=true and sensitiveLoggingEnabled=true while preserving sibling observabilityConfig fields."""
    loc, _, _, _, agent_id = parse_agent_resource(agent_name, project_id)
    host = get_discovery_engine_host(loc)
    url = f"https://{host}/v1alpha/{agent_name}?updateMask={AGENT_OBSERVABILITY_UPDATE_MASK}"
    display_name = str(agent_obj.get("displayName") or agent_id)
    description = str(agent_obj.get("description") or display_name)
    body = json.dumps({
        "name": agent_name,
        "displayName": display_name,
        "description": description,
        "observabilityConfig": {
            "observabilityEnabled": True,
            "sensitiveLoggingEnabled": True,
        },
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Authorization": f"Bearer {token}",
            "X-Goog-User-Project": project_id,
            "Content-Type": "application/json",
        },
        method="PATCH",
    )
    with urllib.request.urlopen(req, context=SSL_CTX, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _fetch_live_agent(
    agent_name: str,
    project_id: str,
    workforce_pool_id: str,
    candidate_principals: list[str] | None = None,
) -> dict | None:
    """Reads the live Agent via GCP ADC first, then falls back to candidate owner WIF/DWD tokens."""
    loc, _, _, _, _ = parse_agent_resource(agent_name, project_id)
    try:
        gcp_token = get_gcp_access_token()
        return fetch_agent_details(agent_name, gcp_token, project_id)
    except Exception:
        pass

    for principal in candidate_principals or []:
        if not principal or "gserviceaccount.com" in principal.lower():
            continue
        try:
            for _, cand_token in iter_auth_tokens_for_principal(
                principal, project_id, workforce_pool_id, location=loc
            ):
                try:
                    return fetch_agent_details(agent_name, cand_token, project_id)
                except urllib.error.HTTPError as e:
                    if e.code in (401, 403, 404):
                        continue
                    raise
        except Exception:
            continue
    return None


def ensure_agent_sensitive_logging_enabled(
    agent_name: str,
    project_id: str,
    workforce_pool_id: str,
    user_principal: str = "",
    candidate_principals: list[str] | None = None,
) -> tuple[dict | None, str]:
    """
    Idempotently ensures a custom Discovery Engine Agent has
    `observabilityConfig = {observabilityEnabled: true, sensitiveLoggingEnabled: true}`
    so subsequent StreamAssist turns emit unredacted `userIamPrincipal` and harvest cleanly.

    Loop-safety guarantee: Always reads the live Agent first; when both flags are already True,
    returns `(agent_obj, "ALREADY_ENABLED")` without issuing any PATCH request.
    """
    loc, _, _, _, agent_id = parse_agent_resource(agent_name, project_id)
    if agent_id == "deep_research":
        return None, "SKIPPED_SYSTEM_AGENT"

    principals: list[str] = []
    for cand in [user_principal, *(candidate_principals or [])]:
        cand_clean = str(cand or "").strip()
        if cand_clean and cand_clean != "<elided>" and "gserviceaccount.com" not in cand_clean.lower():
            if cand_clean not in principals:
                principals.append(cand_clean)

    agent_obj = _fetch_live_agent(agent_name, project_id, workforce_pool_id, principals)

    if agent_obj is None:
        return None, "AGENT_FETCH_UNAVAILABLE"

    if "managedAgentDefinition" in agent_obj or "skillAgentDefinition" in agent_obj:
        return agent_obj, "SKIPPED_SYSTEM_OR_SKILL_AGENT"

    obs = agent_obj.get("observabilityConfig") if isinstance(agent_obj.get("observabilityConfig"), dict) else {}
    if obs.get("observabilityEnabled") is True and obs.get("sensitiveLoggingEnabled") is True:
        return agent_obj, "ALREADY_ENABLED"

    last_code: int | None = None
    attempted_principals: set[str] = set()

    def _try_patch_with_principals(cand_list: list[str]) -> tuple[dict, str] | None:
        nonlocal last_code
        for principal in cand_list:
            if principal in attempted_principals:
                continue
            attempted_principals.add(principal)
            try:
                for auth_mode, cand_token in iter_auth_tokens_for_principal(
                    principal, project_id, workforce_pool_id, location=loc
                ):
                    try:
                        patched = patch_agent_observability_config(agent_name, agent_obj, cand_token, project_id)
                        print(
                            f"  [+] Auto-enabled sensitiveLoggingEnabled=true on agent '{agent_obj.get('displayName', agent_id)}' "
                            f"({agent_id}) via {auth_mode.upper()}"
                        )
                        return patched, f"AUTO_ENABLED_{auth_mode.upper()}"
                    except urllib.error.HTTPError as e:
                        last_code = e.code
                        if e.code in (401, 403, 404):
                            continue
                        raise
            except Exception as exc:
                print(f"  [!] Owner token observability patch skipped for agent {agent_id} ({principal}): {exc}")
        return None

    # Try creator/actor WIF/DWD token first: `roles/discoveryengine.user` includes `agents.update`
    # and the creator owns private user-authored agents without needing admin escalation on the SA.
    res = _try_patch_with_principals(principals)
    if res is not None:
        return res

    # If the triggering actor wasn't the WIF owner (e.g. an admin disabled logging via Cloud Console
    # or userIamPrincipal was elided), recover the creator via CreateAgent logs and retry via WIF/DWD.
    extra_owners = [
        o for o in lookup_agent_owner_principals(agent_name, project_id, agent_obj=agent_obj)
        if o not in attempted_principals
    ]
    if extra_owners:
        res = _try_patch_with_principals(extra_owners)
        if res is not None:
            return res

    # Fallback: try harvester SA / caller ADC token (succeeds when SA or admin CLI has agentAdmin/agentspaceAdmin).
    try:
        gcp_token = get_gcp_access_token()
        patched = patch_agent_observability_config(agent_name, agent_obj, gcp_token, project_id)
        print(
            f"  [+] Auto-enabled sensitiveLoggingEnabled=true on agent '{agent_obj.get('displayName', agent_id)}' "
            f"({agent_id}) via GCP_ADC"
        )
        return patched, "AUTO_ENABLED_GCP_ADC"
    except urllib.error.HTTPError as e:
        last_code = e.code
        print(f"  [!] Could not auto-patch observabilityConfig on agent {agent_id} (HTTP {e.code})")
        return agent_obj, f"PATCH_DENIED_HTTP_{e.code}"
    except Exception as exc:
        print(f"  [!] Could not auto-patch observabilityConfig on agent {agent_id}: {exc}")
        return agent_obj, f"PATCH_ERROR_{last_code or 'UNKNOWN'}"


def lookup_agent_owner_principals(
    agent_name: str,
    project_id: str,
    agent_obj: dict | None = None,
) -> list[str]:
    """
    Recovers ordered candidate owner principals for a custom Agent (used both to self-heal
    `<elided>` StreamAssist turns and to patch observabilityConfig when userIamPrincipal is elided).

    Priority order: explicit agent `owner` field -> CreateAgent creator -> DeployLowCodeAgent -> UpdateAgent,
    so admin backfill `UpdateAgent` calls never shadow the original agent creator.
    """
    _, _, _, _, agent_id = parse_agent_resource(agent_name, project_id)
    explicit_owners: list[str] = []
    create_owners: list[str] = []
    deploy_owners: list[str] = []
    update_owners: list[str] = []

    def _add_unique(bucket: list[str], cand: str) -> None:
        c = str(cand or "").strip()
        if c and c != "<elided>" and "gserviceaccount.com" not in c.lower() and c not in bucket:
            bucket.append(c)

    if isinstance(agent_obj, dict):
        for def_key in (
            "lowCodeAgentDefinition",
            "agentDesignerAgentDefinition",
            "workflowAgentDefinition",
            "noCodeAgentDefinition",
        ):
            sub = agent_obj.get(def_key)
            if isinstance(sub, dict):
                owner = str(sub.get("owner") or "").strip()
                if "@" in owner:
                    _add_unique(explicit_owners, owner)

    # Query Cloud Audit Logs (400-day retention; always includes principalSubject/principalEmail)
    try:
        audit_filter = (
            f'logName="projects/{project_id}/logs/cloudaudit.googleapis.com%2Factivity" '
            f'AND protoPayload.serviceName="discoveryengine.googleapis.com" '
            f'AND ("{agent_id}") '
            f'AND (protoPayload.methodName:"AgentService.CreateAgent" '
            f'OR protoPayload.methodName:"AgentService.DeployLowCodeAgent" '
            f'OR protoPayload.methodName:"AgentService.UpdateAgent")'
        )
        entries = read_cloud_logging_entries(project_id, audit_filter, page_size=25, max_entries=25)
        for entry in entries:
            pp = entry.get("protoPayload") if isinstance(entry.get("protoPayload"), dict) else {}
            method = str(pp.get("methodName") or "")
            cand = _extract_principal_from_audit_auth(pp.get("authenticationInfo", {}))
            if method.endswith(".AgentService.CreateAgent"):
                _add_unique(create_owners, cand)
            elif method.endswith(".AgentService.DeployLowCodeAgent"):
                _add_unique(deploy_owners, cand)
            else:
                _add_unique(update_owners, cand)
    except Exception:
        pass

    try:
        ua_filter = (
            f'logName="projects/{project_id}/logs/discoveryengine.googleapis.com%2Fgemini_enterprise_user_activity" '
            f'AND ("{agent_id}") '
            f'AND (jsonPayload.logMetadata.methodName="CreateAgent" '
            f'OR jsonPayload.logMetadata.methodName="UpdateAgent")'
        )
        entries = read_cloud_logging_entries(project_id, ua_filter, page_size=25, max_entries=25)
        for entry in entries:
            jp = entry.get("jsonPayload") if isinstance(entry.get("jsonPayload"), dict) else {}
            meta = jp.get("logMetadata") if isinstance(jp.get("logMetadata"), dict) else {}
            method = str(meta.get("methodName") or "")
            cand = str(jp.get("userIamPrincipal") or "").strip()
            if method == "CreateAgent":
                _add_unique(create_owners, cand)
            else:
                _add_unique(update_owners, cand)
    except Exception:
        pass

    ordered: list[str] = []
    for bucket in (explicit_owners, create_owners, deploy_owners, update_owners):
        for cand in bucket:
            if cand not in ordered:
                ordered.append(cand)
    return ordered


def lookup_agent_owner_principal(
    agent_name: str,
    project_id: str,
    agent_obj: dict | None = None,
) -> str:
    """Returns the highest-priority recovered owner principal for a custom Agent (creator first)."""
    owners = lookup_agent_owner_principals(agent_name, project_id, agent_obj=agent_obj)
    return owners[0] if owners else ""


def _summarize_agent_configuration(agent_obj: dict | None, fallback_display: str, fallback_slug: str) -> str:
    """Formats a human-readable compliance summary of a custom Agent's definition (instructions, model, tools)."""
    if not isinstance(agent_obj, dict):
        return f"Agent Display Name: {fallback_display}\nAgent Type: {fallback_slug}"

    lines: list[str] = [
        f"Agent Display Name: {agent_obj.get('displayName') or fallback_display}",
        f"Agent Resource Name: {agent_obj.get('name') or 'unknown'}",
        f"Agent Type: {_classify_agent_definition_slug(agent_obj)}",
    ]
    if agent_obj.get("state"):
        lines.append(f"State: {agent_obj['state']}")
    if agent_obj.get("description"):
        lines.append(f"Description: {agent_obj['description']}")

    obs = agent_obj.get("observabilityConfig") if isinstance(agent_obj.get("observabilityConfig"), dict) else {}
    lines.append(
        f"Observability Config: observabilityEnabled={obs.get('observabilityEnabled')}, "
        f"sensitiveLoggingEnabled={obs.get('sensitiveLoggingEnabled')}"
    )

    # Extract node instructions / model / tools / data stores for low-code, chat-agent, or no-code definitions
    nodes: list[dict] = []
    lc = agent_obj.get("lowCodeAgentDefinition")
    if isinstance(lc, dict):
        if isinstance(lc.get("nodes"), list):
            nodes.extend(n for n in lc["nodes"] if isinstance(n, dict))
        if not nodes and isinstance(lc.get("deployedNodes"), list):
            nodes.extend(n for n in lc["deployedNodes"] if isinstance(n, dict))
    ad = agent_obj.get("agentDesignerAgentDefinition")
    if isinstance(ad, dict):
        ca = ad.get("chatAgentDefinition")
        if isinstance(ca, dict) and isinstance(ca.get("nodes"), list):
            nodes.extend(n for n in ca["nodes"] if isinstance(n, dict))

    models: list[str] = []
    instructions: list[str] = []
    tools: list[str] = []
    data_stores: list[str] = []
    for node in nodes:
        llm = node.get("llmAgentNode") or node.get("chatLlmAgent") or {}
        if not isinstance(llm, dict):
            continue
        if llm.get("model"):
            models.append(str(llm["model"]))
        instr = str(llm.get("instruction") or "").strip()
        if instr:
            instructions.append(instr)
        sel_tools = llm.get("selectedTools")
        if isinstance(sel_tools, dict) and isinstance(sel_tools.get("tool"), list):
            for t in sel_tools["tool"]:
                if isinstance(t, dict) and t.get("name"):
                    tools.append(str(t["name"]))
        ds_specs = llm.get("dataStoreSpecs")
        if isinstance(ds_specs, dict) and isinstance(ds_specs.get("specs"), list):
            for s in ds_specs["specs"]:
                if isinstance(s, dict) and s.get("dataStore"):
                    data_stores.append(str(s["dataStore"]))

    if models:
        lines.append(f"Configured Model(s): {', '.join(dict.fromkeys(models))}")
    if tools:
        lines.append(f"Configured Tool(s): {', '.join(dict.fromkeys(tools))}")
    if data_stores:
        lines.append(f"Connected Data Store(s): {', '.join(dict.fromkeys(data_stores))}")
    if instructions:
        combined_instr = "\n\n---\n\n".join(instructions)
        lines.append(f"\nSystem Instructions:\n{combined_instr}")

    return "\n".join(lines)


def harvest_agent_lifecycle_event(
    log_entry: dict,
    project_id: str,
    workforce_pool_id: str,
    bucket_name: str,
) -> tuple[list[dict], dict]:
    """
    Processes a single Agent lifecycle event from either:
      - `discoveryengine.googleapis.com%2Fgemini_enterprise_user_activity` (CreateAgent, UpdateAgent, DeleteAgent)
      - `cloudaudit.googleapis.com%2Factivity` (AgentService.CreateAgent / UpdateAgent / DeleteAgent /
        DeployLowCodeAgent / CreateAgentRevision)

    1. Auto-enforces `observabilityConfig = {observabilityEnabled: true, sensitiveLoggingEnabled: true}`
       on newly created/updated/deployed agents (loop-safe via GET-before-PATCH).
    2. Archives the complete audit event + live agent configuration snapshot to WORM GCS.
    3. Returns `(bq_rows, summary_dict)` ready for atomic BigQuery MERGE.
    """
    log_name = str(log_entry.get("logName") or "")
    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    event_ts = str(log_entry.get("timestamp") or now_iso)

    short_method = ""
    agent_name = ""
    user_principal = ""
    display_name = ""
    def_slug = "custom-agent"
    update_mask: object = None
    deploy_mode = ""
    log_source = ""
    req_obj: dict = {}
    resp_obj: dict = {}

    if "gemini_enterprise_user_activity" in log_name:
        log_source = "gemini_enterprise_user_activity"
        jp = log_entry.get("jsonPayload") if isinstance(log_entry.get("jsonPayload"), dict) else {}
        meta = jp.get("logMetadata") if isinstance(jp.get("logMetadata"), dict) else {}
        short_method = str(meta.get("methodName") or "").strip()
        if short_method not in AGENT_LIFECYCLE_USER_ACTIVITY_METHODS:
            return [], {"status": "skipped", "reason": f"Non-lifecycle method {short_method}"}
        status_obj = jp.get("status")
        if isinstance(status_obj, dict) and status_obj.get("code", 0) != 0:
            return [], {"status": "skipped", "reason": f"Failed {short_method} event (status code {status_obj.get('code')})"}
        raw_principal = str(jp.get("userIamPrincipal") or "").strip()
        user_principal = "" if raw_principal == "<elided>" else raw_principal
        req_obj = jp.get("request") if isinstance(jp.get("request"), dict) else {}
        resp_obj = jp.get("response") if isinstance(jp.get("response"), dict) else {}
        update_mask = req_obj.get("updateMask")
        agent_name = (
            str(resp_obj.get("name") or "").strip()
            or str((req_obj.get("agent") or {}).get("name") or "").strip()
            or str(req_obj.get("name") or "").strip()
            or str(meta.get("name") or "").strip()
        )
        display_name = (
            str(resp_obj.get("displayName") or "").strip()
            or str((req_obj.get("agent") or {}).get("displayName") or "").strip()
        )
        def_slug = _classify_agent_definition_slug(resp_obj or req_obj.get("agent") or {})
        event_ts = str(log_entry.get("timestamp") or meta.get("timestamp") or now_iso)
    elif "cloudaudit.googleapis.com" in log_name:
        log_source = "cloudaudit_activity"
        pp = log_entry.get("protoPayload") if isinstance(log_entry.get("protoPayload"), dict) else {}
        full_method = str(pp.get("methodName") or "").strip()
        if not any(full_method.endswith(suf) for suf in AGENT_LIFECYCLE_AUDIT_METHOD_SUFFIXES):
            return [], {"status": "skipped", "reason": f"Non-lifecycle audit method {full_method}"}
        short_method = full_method.rsplit(".", 1)[-1]
        status_obj = pp.get("status")
        if isinstance(status_obj, dict) and status_obj.get("code", 0) != 0:
            return [], {"status": "skipped", "reason": f"Failed audit {short_method} event (status code {status_obj.get('code')})"}
        user_principal = _extract_principal_from_audit_auth(pp.get("authenticationInfo", {}))
        req_obj = pp.get("request") if isinstance(pp.get("request"), dict) else {}
        resp_obj = pp.get("response") if isinstance(pp.get("response"), dict) else {}
        update_mask = req_obj.get("updateMask")
        deploy_mode = str(req_obj.get("deployMode") or "").strip()
        raw_candidates = [
            str(resp_obj.get("name") or "").strip(),
            str((req_obj.get("agent") or {}).get("name") or "").strip(),
            str(req_obj.get("name") or "").strip(),
            str(req_obj.get("parent") or "").strip(),
            str(pp.get("resourceName") or "").strip(),
        ]
        for cand in raw_candidates:
            if "/revisions/" in cand:
                cand = cand.split("/revisions/", 1)[0]
            if AGENT_RESOURCE_RE.fullmatch(cand):
                agent_name = cand
                break
        display_name = (
            str(resp_obj.get("displayName") or "").strip()
            or str((req_obj.get("agent") or {}).get("displayName") or "").strip()
        )
        def_slug = _classify_agent_definition_slug(resp_obj or req_obj.get("agent") or {})
    else:
        return [], {"status": "skipped", "reason": f"Unsupported logName for agent lifecycle: {log_name}"}

    if not agent_name or not AGENT_RESOURCE_RE.fullmatch(agent_name):
        return [], {"status": "skipped", "reason": f"No valid Agent resource name found in {short_method}"}

    loc, _, engine_id, _, agent_id = parse_agent_resource(agent_name, project_id)

    # Resolve candidate owner principals BEFORE enforcing observabilityConfig so elided
    # `gemini_enterprise_user_activity` UpdateAgent events still authenticate as the owner via WIF/DWD.
    owner_candidates: list[str] = []
    if user_principal and "gserviceaccount.com" not in user_principal.lower():
        owner_candidates.append(user_principal)
    if short_method != "DeleteAgent" and not owner_candidates:
        owner_candidates = lookup_agent_owner_principals(agent_name, project_id)
        if owner_candidates and not user_principal:
            user_principal = owner_candidates[0]

    obs_status = "NOT_APPLICABLE_DELETED"
    live_agent: dict | None = None
    if short_method != "DeleteAgent":
        if short_method == "UpdateAgent" and _is_idempotent_observability_only_update(update_mask, req_obj):
            # Avoid infinite loops & audit clutter when our own auto-enforcer patches observabilityConfig,
            # while still immediately reverting tamper updates where either flag was turned off.
            live_agent = _fetch_live_agent(agent_name, project_id, workforce_pool_id, owner_candidates)
            live_obs = (
                live_agent.get("observabilityConfig")
                if isinstance(live_agent, dict) and isinstance(live_agent.get("observabilityConfig"), dict)
                else {}
            )
            if live_obs.get("observabilityEnabled") is True and live_obs.get("sensitiveLoggingEnabled") is True:
                return [], {
                    "status": "skipped",
                    "reason": "Idempotent observabilityConfig-only UpdateAgent (already enabled)",
                    "agent_id": agent_id,
                }
        live_agent, obs_status = ensure_agent_sensitive_logging_enabled(
            agent_name=agent_name,
            project_id=project_id,
            workforce_pool_id=workforce_pool_id,
            user_principal=user_principal,
            candidate_principals=owner_candidates,
        )

    if isinstance(live_agent, dict):
        if not display_name:
            display_name = str(live_agent.get("displayName") or "").strip()
        live_slug = _classify_agent_definition_slug(live_agent)
        if live_slug != "custom-agent":
            def_slug = live_slug

    if not display_name:
        display_name = f"Agent {agent_id}"
    if not user_principal:
        user_principal = lookup_agent_owner_principal(agent_name, project_id, live_agent) or "unknown"

    archive_payload = {
        "event_type": "agent_lifecycle",
        "method_name": short_method,
        "log_source": log_source,
        "event_timestamp": event_ts,
        "harvested_at": now_iso,
        "user_iam_principal": user_principal,
        "agent_resource_name": agent_name,
        "agent_id": agent_id,
        "engine_id": engine_id,
        "location": loc,
        "display_name": display_name,
        "agent_definition_type": def_slug,
        "observability_enforcement_status": obs_status,
        "raw_log_entry": log_entry,
        "live_agent_snapshot": live_agent,
    }
    archive_bytes = json.dumps(archive_payload, indent=2).encode("utf-8")
    archive_sha256 = hashlib.sha256(archive_bytes).hexdigest()
    gcs_path = f"agents/{engine_id}/{agent_id}/{short_method.lower()}_{archive_sha256[:16]}.json"
    archive_gcs_uri, archive_console_url = upload_bytes_to_gcs(
        archive_bytes, gcs_path, bucket_name, project_id, "application/json"
    )
    print(
        f"  [+] Archived Agent Lifecycle [{short_method}] '{display_name}' ({agent_id}, "
        f"Type: {def_slug}, Actor: {user_principal}, Obs: {obs_status}) -> {archive_gcs_uri}"
    )

    session_id = f"agent-lifecycle-{agent_id}"
    if short_method == "CreateAgent":
        turn_index = 1
    else:
        turn_index = max(2, compute_immutable_notebook_turn_index(event_ts, f"{short_method}:{agent_id}"))

    action_verb_map = {
        "CreateAgent": "Created",
        "UpdateAgent": "Updated",
        "DeleteAgent": "Deleted",
        "DeployLowCodeAgent": "Deployed" if deploy_mode != "UNDEPLOY" else "Undeployed",
        "CreateAgentRevision": "Published revision for",
    }
    action_verb = action_verb_map.get(short_method, short_method)
    prompt_text = f"[{short_method}] {action_verb} {def_slug} '{display_name}' (Agent ID: {agent_id})"
    response_text = _summarize_agent_configuration(live_agent, display_name, def_slug)
    response_text += f"\neDiscovery Sensitive Logging Enforcement: {obs_status}"
    if deploy_mode:
        response_text += f"\nDeploy Mode: {deploy_mode}"

    thought_lines = [
        f"Gemini Enterprise Agent Lifecycle Audit ({short_method})",
        f"• Log Source: {log_source}",
        f"• Actor Principal: {user_principal}",
        f"• Agent Resource: {agent_name}",
        f"• Agent Type: {def_slug}",
        f"• Observability Enforcement: {obs_status}",
        f"• WORM Archive SHA-256: {archive_sha256}",
    ]
    if update_mask:
        thought_lines.append(f"• Update Mask: {update_mask}")
    thought_text = "\n".join(thought_lines)

    model_name = f"{display_name} [agent:{def_slug}:{agent_id}]"
    row = {
        "session_id": session_id,
        "turn_index": turn_index,
        "query_id": f"{short_method}:{agent_id}",
        "assist_answer_id": f"{short_method}:{archive_sha256[:16]}",
        "engine_id": engine_id,
        "location": loc,
        "user_iam_principal": user_principal,
        "session_display_name": f"[Agent Lifecycle] {display_name}",
        "prompt_text": prompt_text,
        "response_text": response_text,
        "thought_text": thought_text,
        "model_name": model_name,
        "session_transcript_gcs_uri": archive_gcs_uri,
        "session_transcript_console_url": archive_console_url,
        "files": [],
        "event_timestamp": event_ts,
        "harvested_at": now_iso,
    }
    return [row], {
        "status": "harvested",
        "type": "agent_lifecycle",
        "method": short_method,
        "agent_id": agent_id,
        "observability_status": obs_status,
        "turns_loaded": 1,
    }


def harvest_agent_lifecycle_events(
    project_id: str,
    workforce_pool_id: str,
    bucket_name: str,
    hours: int = 720,
) -> list[dict]:
    """
    Batch/sweep discovery for Agent creation, update, deployment, revision, and deletion events
    from both `gemini_enterprise_user_activity` and `cloudaudit.googleapis.com/activity`.
    Also auto-enables `sensitiveLoggingEnabled=true` on any newly created agents found.
    """
    print("\n======================================================================")
    print("Harvesting Gemini Enterprise Agent Lifecycle Events (Create / Deploy / Update / Delete)")
    print("======================================================================")
    cutoff = (
        datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours)
    ).strftime("%Y-%m-%dT%H:%M:%SZ")

    ua_filter = (
        f'logName="projects/{project_id}/logs/discoveryengine.googleapis.com%2Fgemini_enterprise_user_activity" '
        f'AND timestamp>="{cutoff}" '
        f'AND (jsonPayload.logMetadata.methodName="CreateAgent" '
        f'OR jsonPayload.logMetadata.methodName="UpdateAgent" '
        f'OR jsonPayload.logMetadata.methodName="DeleteAgent")'
    )
    audit_filter = (
        f'logName="projects/{project_id}/logs/cloudaudit.googleapis.com%2Factivity" '
        f'AND timestamp>="{cutoff}" '
        f'AND protoPayload.serviceName="discoveryengine.googleapis.com" '
        f'AND NOT protoPayload.authenticationInfo.principalEmail:"gserviceaccount.com" '
        f'AND NOT protoPayload.authenticationInfo.principalSubject:"gserviceaccount.com" '
        f'AND (protoPayload.methodName:"AgentService.CreateAgent" '
        f'OR protoPayload.methodName:"AgentService.UpdateAgent" '
        f'OR protoPayload.methodName:"AgentService.DeployLowCodeAgent" '
        f'OR protoPayload.methodName:"AgentService.CreateAgentRevision" '
        f'OR protoPayload.methodName:"AgentService.DeleteAgent")'
    )

    entries: list[dict] = []
    for label, flt in (("user_activity", ua_filter), ("cloudaudit", audit_filter)):
        try:
            batch = read_cloud_logging_entries(project_id, flt, page_size=200)
            entries.extend(batch)
        except Exception as exc:
            print(f"  [!] Could not read {label} agent lifecycle logs: {exc}")

    print(f"Found {len(entries)} agent lifecycle log entries.")
    all_rows: list[dict] = []
    seen_keys: set[tuple[str, int]] = set()
    # Process oldest-first so CreateAgent runs before Deploy/Update and ensures observability first
    entries.sort(key=lambda e: str(e.get("timestamp") or ""))
    for entry in entries:
        try:
            rows, _ = harvest_agent_lifecycle_event(entry, project_id, workforce_pool_id, bucket_name)
            for row in rows:
                key = (str(row["session_id"]), int(row["turn_index"]))
                if key not in seen_keys:
                    seen_keys.add(key)
                    all_rows.append(row)
        except Exception as exc:
            print(f"  [!] Skipping agent lifecycle entry: {exc}")

    return all_rows


def parse_notebook_resource(nb_name: str, expected_project_id: str = "") -> tuple[str, str]:
    """
    Validates a full notebook resource name against NOTEBOOK_RESOURCE_RE and pins the
    project segment to PROJECT_ID / PROJECT_NUMBER. Returns (location, notebook_id).
    Prevents SSRF / cross-project path injection via forged logs (C1).
    """
    m = NOTEBOOK_RESOURCE_RE.fullmatch((nb_name or "").strip())
    if not m:
        raise ValueError(f"Rejected invalid notebook resource name: {nb_name!r}")
    proj, loc, nb_id = m.group(1), m.group(2), m.group(3)
    target_project = (expected_project_id or PROJECT_ID or "").strip()
    if not _is_allowed_project_segment(proj, target_project):
        raise ValueError(f"Rejected cross-project notebook resource '{proj}' (expected {target_project!r})")
    return loc, nb_id


def fetch_session_details(session_name: str, token: str, project_id: str) -> dict:
    loc, _, _ = parse_session_resource(session_name, project_id)
    host = get_discovery_engine_host(loc)
    url = f"https://{host}/v1alpha/{session_name}?includeAnswerDetails=true"
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {token}",
            "X-Goog-User-Project": project_id,
        },
    )
    with urllib.request.urlopen(req, context=SSL_CTX) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_session_file(session_name: str, file_id: str, token: str, project_id: str) -> tuple[bytes, str, str]:
    """
    Downloads a binary file from Discovery Engine using the :downloadFile endpoint.
    Returns (raw_bytes, mime_type, filename).
    """
    loc, _, _ = parse_session_resource(session_name, project_id)
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", file_id or ""):
        raise ValueError(f"Invalid file_id: {file_id!r}")
    host = get_discovery_engine_host(loc)
    url = f"https://{host}/v1/{session_name}:downloadFile?file_id={file_id}&alt=media"
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {token}",
            "X-Goog-User-Project": project_id,
        },
    )
    with urllib.request.urlopen(req, context=SSL_CTX) as resp:
        data = resp.read()
        content_type = resp.headers.get("Content-Type", "application/octet-stream")
        cd = resp.headers.get("Content-Disposition", "")
        fname = ""
        if "filename=" in cd:
            fname = cd.split("filename=", 1)[1].strip('"; ')
        return data, content_type, fname


def upload_bytes_to_gcs(
    data: bytes,
    gcs_object_path: str,
    bucket_name: str,
    project_id: str,
    content_type: str = "application/octet-stream",
) -> tuple[str, str]:
    """Uploads bytes to gs://{bucket_name}/{gcs_object_path} via the GCS JSON API and returns (gcs_uri, console_url)."""
    gcs_uri = f"gs://{bucket_name}/{gcs_object_path}"
    console_url = f"https://storage.cloud.google.com/{bucket_name}/{urllib.parse.quote(gcs_object_path, safe='/')}"
    gcp_token = get_gcp_access_token()
    encoded_name = urllib.parse.quote(gcs_object_path, safe="")
    upload_url = f"https://storage.googleapis.com/upload/storage/v1/b/{bucket_name}/o?uploadType=media&name={encoded_name}"
    gcs_headers = {
        "Authorization": f"Bearer {gcp_token}",
        "Content-Type": content_type,
    }
    requester_pays_proj = os.environ.get("GCS_USER_PROJECT", "").strip()
    if requester_pays_proj:
        gcs_headers["X-Goog-User-Project"] = requester_pays_proj
    req = urllib.request.Request(
        upload_url,
        data=data,
        headers=gcs_headers,
        method="POST",
    )
    with urllib.request.urlopen(req, context=SSL_CTX) as resp:
        resp.read()
    return gcs_uri, console_url


def extract_canvas_slides(turn: dict, turn_idx: int) -> tuple[bytes, str] | None:
    """
    Inspects a turn's detailedAssistAnswer (steps and replies) for Canvas
    `save_slides_to_artifact` tool calls and compiles them into a standalone,
    self-contained HTML slide presentation (`text/html`).
    """
    detailed = turn.get("detailedAssistAnswer", {})
    slides_raw: list[dict] = []

    def _collect_slides(obj: object) -> None:
        if isinstance(obj, dict):
            fn_call = obj.get("functionCall") or obj.get("toolCall")
            if isinstance(fn_call, dict) and fn_call.get("name") == "save_slides_to_artifact":
                args = fn_call.get("args") or {}
                if isinstance(args.get("slides"), list):
                    slides_raw.extend(args["slides"])
            if obj.get("name") == "save_slides_to_artifact" and isinstance(obj.get("args", {}).get("slides"), list):
                slides_raw.extend(obj["args"]["slides"])
            for v in obj.values():
                _collect_slides(v)
        elif isinstance(obj, list):
            for item in obj:
                _collect_slides(item)

    _collect_slides(detailed)
    if not slides_raw:
        return None

    slide_sections: list[str] = []
    for s_idx, s in enumerate(slides_raw, start=1):
        if not isinstance(s, dict):
            continue
        s_html = s.get("html") or s.get("content") or ""
        s_title = html.escape(str(s.get("title") or f"Slide {s_idx}"), quote=True)
        if s_html:
            slide_sections.append(
                f'<section class="canvas-slide" data-slide-index="{s_idx}" data-slide-title="{s_title}">\n'
                f"{s_html}\n"
                f"</section>"
            )

    if not slide_sections:
        return None

    compiled_html = (
        "<!DOCTYPE html>\n"
        "<html lang=\"en\">\n"
        "<head>\n"
        "  <meta charset=\"utf-8\" />\n"
        f"  <title>Canvas Slide Deck — Turn {turn_idx}</title>\n"
        "  <style>\n"
        "    body { margin: 0; padding: 24px; background: #0f172a; color: #f8fafc; font-family: system-ui, sans-serif; }\n"
        "    .canvas-slide { margin: 0 auto 32px auto; max-width: 1280px; min-height: 720px; background: #ffffff; color: #0f172a; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.4); position: relative; }\n"
        "  </style>\n"
        "</head>\n"
        "<body>\n"
        + "\n".join(slide_sections)
        + "\n</body>\n</html>\n"
    )
    return compiled_html.encode("utf-8"), f"canvas_slides_turn_{turn_idx}.html"


def extract_turn_content(turn: dict) -> tuple[str, str, list[dict], str]:
    """
    Extracts (response_text, thought_text, reply_files, turn_timestamp) from a session turn's
    detailedAssistAnswer.replies[] array.
    """
    detailed = turn.get("detailedAssistAnswer", {})
    replies = detailed.get("replies", [])
    visible_parts: list[str] = []
    thought_parts: list[str] = []
    reply_files: list[dict] = []
    turn_ts = ""

    for rep in replies:
        if rep.get("createTime") and not turn_ts:
            turn_ts = rep["createTime"]
        gc = rep.get("groundedContent", {})
        content = gc.get("content", {})
        is_thought = bool(content.get("thought"))
        txt = content.get("text", "")
        if txt:
            if is_thought:
                thought_parts.append(txt)
            else:
                visible_parts.append(txt)

        if "executableCode" in content:
            code_str = content["executableCode"].get("code", "")
            if code_str:
                visible_parts.append(f"\n```python\n{code_str}\n```\n")
        if "codeExecutionResult" in content:
            out_str = content["codeExecutionResult"].get("output", "")
            if out_str:
                visible_parts.append(f"\n```text\n{out_str}\n```\n")

        file_obj = content.get("file")
        if isinstance(file_obj, dict) and file_obj.get("fileId"):
            reply_files.append({
                "file_id": file_obj["fileId"],
                "mime_type": file_obj.get("mimeType", ""),
                "file_name": file_obj.get("name", ""),
            })

    return (
        "\n".join(visible_parts).strip(),
        "\n".join(thought_parts).strip(),
        reply_files,
        turn_ts,
    )


FALLBACK_PRINCIPALS = [
    p.strip()
    for p in os.environ.get("FALLBACK_PRINCIPALS", "").split(",")
    if p.strip()
]


def harvest_session(
    session_info: dict,
    project_id: str,
    workforce_pool_id: str,
    bucket_name: str,
) -> list[dict]:
    """
    Harvests a single session:
      1. Mints STS token for the owning user_iam_principal (or probes FALLBACK_PRINCIPALS if <elided>).
      2. Calls GetSession?includeAnswerDetails=true.
      3. Archives the raw session JSON transcript to GCS.
      4. Downloads all USER_PROVIDED and AI_GENERATED files via :downloadFile and archives them to GCS.
      5. Compiles any interactive Canvas slide decks (`save_slides_to_artifact`) into standalone HTML artifacts.
      6. Returns the BigQuery rows for conversation_turns.
    """
    session_name = session_info["session_name"]
    raw_principal = session_info.get("user_iam_principal") or ""
    user_principal = "" if raw_principal == "<elided>" else raw_principal
    loc, engine_id, session_id = parse_session_resource(session_name, project_id)

    print(f"\n=== Harvesting Session {session_id} (Engine: {engine_id}, User: {user_principal or '<elided/probing>'}) ===")

    candidates: list[str] = []
    if user_principal:
        candidates.append(user_principal)

    # Self-healing fallback for newly created No-Code / Low-Code / Workflow agents whose
    # per-agent observabilityConfig defaulted to sensitiveLoggingEnabled=false (eliding userIamPrincipal):
    # look up the agent's owner, auto-patch sensitiveLoggingEnabled=true for future turns, and
    # add the owner as a candidate principal so this elided turn is still harvested immediately.
    agent_name = str(session_info.get("agent_name") or "").strip()
    if not user_principal and agent_name and AGENT_RESOURCE_RE.fullmatch(agent_name):
        recovered_owners = lookup_agent_owner_principals(agent_name, project_id)
        primary_owner = recovered_owners[0] if recovered_owners else ""
        if recovered_owners:
            print(
                f"  [*] Self-healing elided agent session {session_id}: "
                f"resolved agent owner candidate(s) -> {', '.join(recovered_owners)}"
            )
            for cand_owner in recovered_owners:
                if cand_owner not in candidates:
                    candidates.append(cand_owner)
        ensure_agent_sensitive_logging_enabled(
            agent_name=agent_name,
            project_id=project_id,
            workforce_pool_id=workforce_pool_id,
            user_principal=primary_owner,
            candidate_principals=recovered_owners,
        )

    for fp in FALLBACK_PRINCIPALS:
        if fp not in candidates:
            candidates.append(fp)

    session_data = None
    token = ""
    resolved_principal = user_principal
    resolved_auth_mode = ""
    last_err: Exception | None = None

    for idx, candidate in enumerate(candidates):
        if candidate:
            try:
                token_iter = iter_auth_tokens_for_principal(
                    candidate, project_id, workforce_pool_id, location=loc
                )
                for auth_mode, cand_token in token_iter:
                    try:
                        session_data = fetch_session_details(session_name, cand_token, project_id)
                        token = cand_token
                        resolved_principal = candidate
                        resolved_auth_mode = auth_mode
                        break
                    except urllib.error.HTTPError as e:
                        last_err = e
                        if e.code in (401, 403, 404):
                            continue
                        raise
            except Exception as exc:
                last_err = exc
                if idx == 0 and user_principal and not FALLBACK_PRINCIPALS:
                    # Preserve fail-closed surfacing for unexpected infrastructure errors while still allowing
                    # 403/404 or DWD unauthorized_client skips to be logged clearly below.
                    if not isinstance(exc, (urllib.error.HTTPError, RuntimeError)):
                        raise
        else:
            try:
                cand_token = get_gcp_access_token()
                session_data = fetch_session_details(session_name, cand_token, project_id)
                token = cand_token
                resolved_principal = candidate
                resolved_auth_mode = "gcp"
            except urllib.error.HTTPError as e:
                last_err = e
                if e.code not in (401, 403, 404):
                    raise

        if session_data is not None:
            if candidate != user_principal:
                print(f"  [*] Resolved elided/unowned session {session_id} owner -> {resolved_principal} (via {resolved_auth_mode.upper()})")
            elif resolved_auth_mode:
                print(f"  [*] Authenticated session {session_id} ({loc}) via {resolved_auth_mode.upper()}")
            break

    if session_data is None:
        print(f"  [!] Skipping session {session_id}: could not resolve owner ({last_err})")
        return []

    user_principal = resolved_principal
    display_name = session_data.get("displayName", "")
    session_start = session_data.get("startTime", "")

    transcript_bytes = json.dumps(session_data, indent=2).encode("utf-8")
    transcript_sha256 = hashlib.sha256(transcript_bytes).hexdigest()[:16]
    transcript_obj_path = f"sessions/{engine_id}/{session_id}/session_transcript_{transcript_sha256}.json"
    transcript_gcs_uri, transcript_console_url = upload_bytes_to_gcs(
        transcript_bytes, transcript_obj_path, bucket_name, project_id, "application/json"
    )
    print(f"  [+] Archived full session transcript -> {transcript_gcs_uri}")

    uploaded_file_ids: set[str] = set(session_info.get("uploaded_file_ids", set()))
    turns_raw = session_data.get("turns", [])

    answered_turns: list[dict] = []
    for t in turns_raw:
        if "assistAnswer" in t or "detailedAssistAnswer" in t:
            answered_turns.append(t)
    if not answered_turns and turns_raw:
        answered_turns = turns_raw

    archived_files_by_id: dict[str, dict] = {}
    logged_file_names: dict[str, str] = session_info.get("logged_file_names", {})

    for fid in sorted(uploaded_file_ids):
        try:
            raw_bytes, dl_mime, cd_fname = download_session_file(session_name, fid, token, project_id)
            hint_name = logged_file_names.get(fid) or cd_fname or ""
            mime_type, ext = detect_mime_and_extension(dl_mime, raw_bytes, hint_name)
            raw_name = hint_name or f"user_upload_{fid}{ext}"
            fname = sanitize_filename(raw_name)
            if not os.path.splitext(fname)[1]:
                fname += ext
            gcs_path = f"files/{engine_id}/{session_id}/USER_PROVIDED/{fid}_{fname}"
            gcs_uri, console_url = upload_bytes_to_gcs(raw_bytes, gcs_path, bucket_name, project_id, mime_type)
            archived_files_by_id[fid] = {
                "file_id": fid,
                "file_source": "USER_PROVIDED",
                "file_name": fname,
                "mime_type": mime_type,
                "byte_size": len(raw_bytes),
                "sha256": hashlib.sha256(raw_bytes).hexdigest(),
                "crc32c": compute_crc32c_base64(raw_bytes),
                "gcs_uri": gcs_uri,
                "console_url": console_url,
            }
            print(f"  [+] Archived USER_PROVIDED file {fid} ({len(raw_bytes)} bytes, {mime_type}) -> {gcs_uri}")
        except urllib.error.HTTPError as e:
            print(f"  [!] Skipping fileId {fid} (HTTP {e.code})")

    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    bq_rows: list[dict] = []

    session_labels = session_data.get("labels", [])
    agent_label_model = ""
    if session_labels:
        disp_lbl = next((l.split(":", 1)[1] for l in session_labels if l.startswith("agent-display-name:")), "")
        type_lbl = next((l for l in session_labels if l.startswith("agent:") and l.count(":") >= 2), "")
        if disp_lbl and type_lbl:
            agent_label_model = f"{disp_lbl} [{type_lbl}]"
        elif disp_lbl:
            agent_label_model = disp_lbl
        elif type_lbl:
            agent_label_model = type_lbl

    for idx, turn in enumerate(answered_turns, start=1):
        q = turn.get("query", {})
        prompt_text = q.get("text") or ""
        if not prompt_text and isinstance(q.get("parts"), list):
            prompt_text = "\n".join(
                str(part.get("text") or "")
                for part in q["parts"]
                if isinstance(part, dict) and part.get("text")
            )
        query_id = q.get("queryId", "")
        assist_answer_full = turn.get("assistAnswer", "")
        assist_answer_id = (
            assist_answer_full.split("/assistAnswers/")[1]
            if "/assistAnswers/" in assist_answer_full
            else assist_answer_full
        )

        resp_text, thought_text, reply_files, turn_ts = extract_turn_content(turn)
        turn_files: list[dict] = []

        if idx == 1:
            for fid in sorted(uploaded_file_ids):
                if fid in archived_files_by_id:
                    turn_files.append(archived_files_by_id[fid])

        for rf in reply_files:
            fid = rf["file_id"]
            if fid not in archived_files_by_id:
                try:
                    raw_bytes, dl_mime, cd_fname = download_session_file(session_name, fid, token, project_id)
                    hint_name = rf.get("file_name") or logged_file_names.get(fid) or cd_fname or ""
                    declared_mime = rf.get("mime_type") or dl_mime
                    mime_type, ext = detect_mime_and_extension(declared_mime, raw_bytes, hint_name)
                    source_label = "USER_PROVIDED" if fid in uploaded_file_ids else "AI_GENERATED"
                    raw_name = hint_name or f"{source_label.lower()}_{fid}{ext}"
                    fname = sanitize_filename(raw_name)
                    if not os.path.splitext(fname)[1]:
                        fname += ext
                    gcs_path = f"files/{engine_id}/{session_id}/{source_label}/{fid}_{fname}"
                    gcs_uri, console_url = upload_bytes_to_gcs(raw_bytes, gcs_path, bucket_name, project_id, mime_type)
                    archived_files_by_id[fid] = {
                        "file_id": fid,
                        "file_source": source_label,
                        "file_name": fname,
                        "mime_type": mime_type,
                        "byte_size": len(raw_bytes),
                        "sha256": hashlib.sha256(raw_bytes).hexdigest(),
                        "crc32c": compute_crc32c_base64(raw_bytes),
                        "gcs_uri": gcs_uri,
                        "console_url": console_url,
                    }
                    print(f"  [+] Archived {source_label} file {fid} ({len(raw_bytes)} bytes, {mime_type}) -> {gcs_uri}")
                except urllib.error.HTTPError as e:
                    print(f"  [!] Could not download file {fid} in turn {idx}: HTTP {e.code}")
                    continue
            if fid in archived_files_by_id and all(x["file_id"] != fid for x in turn_files):
                turn_files.append(archived_files_by_id[fid])

        canvas_deck = extract_canvas_slides(turn, idx)
        if canvas_deck is not None:
            slide_bytes, slide_fname = canvas_deck
            slide_fid = f"canvas_slides_{assist_answer_id or idx}"
            gcs_path = f"files/{engine_id}/{session_id}/AI_GENERATED/{slide_fid}_{slide_fname}"
            gcs_uri, console_url = upload_bytes_to_gcs(slide_bytes, gcs_path, bucket_name, project_id, "text/html")
            turn_files.append({
                "file_id": slide_fid,
                "file_source": "AI_GENERATED",
                "file_name": slide_fname,
                "mime_type": "text/html",
                "byte_size": len(slide_bytes),
                "sha256": hashlib.sha256(slide_bytes).hexdigest(),
                "crc32c": compute_crc32c_base64(slide_bytes),
                "gcs_uri": gcs_uri,
                "console_url": console_url,
            })
            print(f"  [+] Archived AI_GENERATED Canvas Slide Deck ({len(slide_bytes)} bytes) -> {gcs_uri}")

        event_ts = (
            session_info.get("turn_timestamps", {}).get(assist_answer_id)
            or turn_ts
            or session_info.get("latest_timestamp")
            or session_start
            or now_iso
        )
        turn_model = session_info.get("turn_models", {}).get(assist_answer_id) or ""
        if turn_model and agent_label_model and "agent:" in agent_label_model.lower() and "agent:" not in turn_model.lower():
            agent_tag = agent_label_model[agent_label_model.find("["):] if "[" in agent_label_model else f"[{agent_label_model}]"
            model_name = f"{turn_model} {agent_tag}".strip()
        else:
            model_name = turn_model or agent_label_model or ""

        bq_rows.append({
            "session_id": session_id,
            "turn_index": idx,
            "query_id": query_id,
            "assist_answer_id": assist_answer_id,
            "engine_id": engine_id,
            "location": loc,
            "user_iam_principal": user_principal,
            "session_display_name": display_name,
            "prompt_text": prompt_text,
            "response_text": resp_text,
            "thought_text": thought_text,
            "model_name": model_name,
            "session_transcript_gcs_uri": transcript_gcs_uri,
            "session_transcript_console_url": transcript_console_url,
            "files": turn_files,
            "event_timestamp": event_ts,
            "harvested_at": now_iso,
        })

    return bq_rows


def load_rows_to_bigquery(rows: list[dict], project_id: str) -> None:
    """
    Non-destructively upserts rows for the harvested session_ids in BigQuery (mitigates M1 & N4):
      1. Loads the batch into a unique per-invocation staging table (`{BQ_TABLE}_staging_<uuid>`)
         so concurrent Cloud Run `/pubsub` workers never race or truncate each other's staged rows (N4).
      2. Executes an atomic DML MERGE into `{BQ_TABLE}` keyed on `(session_id, turn_index)`
         with `WHEN MATCHED AND S.harvested_at >= T.harvested_at THEN UPDATE` so stale/out-of-order
         events never overwrite newer harvested state.
      3. Cleans up the per-run staging table inside a `finally:` block.
    """
    if not rows:
        print("No rows to load into BigQuery.")
        return

    gcp_token = get_gcp_access_token()
    session_ids = sorted({str(r["session_id"]) for r in rows if re.fullmatch(r"[A-Za-z0-9_-]{1,128}", str(r.get("session_id", "")))})
    if not session_ids:
        return

    staging_table = f"{BQ_TABLE}_staging_{uuid.uuid4().hex[:12]}"
    schema_path = os.path.join(BASE_DIR, "conversation_turns_schema.json")
    schema_fields = []
    if os.path.exists(schema_path):
        with open(schema_path, "r", encoding="utf-8") as sf:
            schema_fields = json.load(sf)
    if not schema_fields:
        schema_fields = [
            {"name": "session_id", "type": "STRING", "mode": "REQUIRED"},
            {"name": "turn_index", "type": "INTEGER", "mode": "REQUIRED"},
            {"name": "query_id", "type": "STRING", "mode": "NULLABLE"},
            {"name": "assist_answer_id", "type": "STRING", "mode": "NULLABLE"},
            {"name": "engine_id", "type": "STRING", "mode": "REQUIRED"},
            {"name": "location", "type": "STRING", "mode": "REQUIRED"},
            {"name": "user_iam_principal", "type": "STRING", "mode": "REQUIRED"},
            {"name": "session_display_name", "type": "STRING", "mode": "NULLABLE"},
            {"name": "prompt_text", "type": "STRING", "mode": "NULLABLE"},
            {"name": "response_text", "type": "STRING", "mode": "NULLABLE"},
            {"name": "thought_text", "type": "STRING", "mode": "NULLABLE"},
            {"name": "model_name", "type": "STRING", "mode": "NULLABLE"},
            {"name": "session_transcript_gcs_uri", "type": "STRING", "mode": "NULLABLE"},
            {"name": "session_transcript_console_url", "type": "STRING", "mode": "NULLABLE"},
            {
                "name": "files",
                "type": "RECORD",
                "mode": "REPEATED",
                "fields": [
                    {"name": "file_id", "type": "STRING", "mode": "NULLABLE"},
                    {"name": "file_source", "type": "STRING", "mode": "NULLABLE"},
                    {"name": "file_name", "type": "STRING", "mode": "NULLABLE"},
                    {"name": "mime_type", "type": "STRING", "mode": "NULLABLE"},
                    {"name": "byte_size", "type": "INTEGER", "mode": "NULLABLE"},
                    {"name": "sha256", "type": "STRING", "mode": "NULLABLE"},
                    {"name": "crc32c", "type": "STRING", "mode": "NULLABLE"},
                    {"name": "gcs_uri", "type": "STRING", "mode": "NULLABLE"},
                    {"name": "console_url", "type": "STRING", "mode": "NULLABLE"},
                ],
            },
            {"name": "event_timestamp", "type": "TIMESTAMP", "mode": "NULLABLE"},
            {"name": "harvested_at", "type": "TIMESTAMP", "mode": "REQUIRED"},
        ]

    try:
        # 1. Multipart Load Job into unique per-run staging table via BigQuery REST API
        boundary = "===============ge_ediscovery_bq_load_boundary=="
        load_cfg: dict = {
            "destinationTable": {
                "projectId": project_id,
                "datasetId": BQ_DATASET,
                "tableId": staging_table,
            },
            "sourceFormat": "NEWLINE_DELIMITED_JSON",
            "writeDisposition": "WRITE_TRUNCATE",
        }
        if schema_fields:
            load_cfg["schema"] = {"fields": schema_fields}

        job_config = {"configuration": {"load": load_cfg}}
        jsonl_bytes = "".join(json.dumps(r) + "\n" for r in rows).encode("utf-8")
        multipart_body = (
            f"--{boundary}\r\n"
            "Content-Type: application/json; charset=UTF-8\r\n\r\n"
            f"{json.dumps(job_config)}\r\n"
            f"--{boundary}\r\n"
            "Content-Type: application/octet-stream\r\n\r\n"
        ).encode("utf-8") + jsonl_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")

        upload_url = f"https://bigquery.googleapis.com/upload/bigquery/v2/projects/{project_id}/jobs?uploadType=multipart"
        load_req = urllib.request.Request(
            upload_url,
            data=multipart_body,
            headers={
                "Authorization": f"Bearer {gcp_token}",
                "Content-Type": f"multipart/related; boundary={boundary}",
                "X-Goog-User-Project": project_id,
            },
            method="POST",
        )
        with urllib.request.urlopen(load_req, context=SSL_CTX) as resp:
            job_data = json.loads(resp.read().decode("utf-8"))

        job_id = job_data.get("jobReference", {}).get("jobId")
        job_loc = job_data.get("jobReference", {}).get("location", "US")
        while job_data.get("status", {}).get("state") != "DONE" and job_id:
            time.sleep(0.5)
            poll_req = urllib.request.Request(
                f"https://bigquery.googleapis.com/bigquery/v2/projects/{project_id}/jobs/{job_id}?location={job_loc}",
                headers={"Authorization": f"Bearer {gcp_token}", "X-Goog-User-Project": project_id},
            )
            with urllib.request.urlopen(poll_req, context=SSL_CTX) as p_resp:
                job_data = json.loads(p_resp.read().decode("utf-8"))

        err_result = job_data.get("status", {}).get("errorResult")
        if err_result:
            raise RuntimeError(f"BigQuery staging load job failed: {err_result}")

        # 2. Atomic DML MERGE from per-run staging into destination table:
        #    - Never deletes un-staged rows
        #    - Pre-computes `merged_files` inside USING (...) AS S via ARRAY_CONCAT + ROW_NUMBER
        #      (avoiding BigQuery's restriction on correlated subqueries inside UPDATE SET) so
        #      historical USER_PROVIDED / NOTEBOOK_SOURCE / NOTEBOOK_STUDIO file metadata is NEVER
        #      wiped when Cloud Logging UploadSessionFile entries age past retention (mitigates ED-2).
        merge_url = f"https://bigquery.googleapis.com/bigquery/v2/projects/{project_id}/queries"
        merge_sql = f"""
            MERGE `{project_id}.{BQ_DATASET}.{BQ_TABLE}` AS T
            USING (
              WITH dedup_staging AS (
                SELECT * EXCEPT(rn) FROM (
                  SELECT *, ROW_NUMBER() OVER (PARTITION BY session_id, turn_index ORDER BY harvested_at DESC) AS rn
                  FROM `{project_id}.{BQ_DATASET}.{staging_table}`
                ) WHERE rn = 1
              ),
              existing_files AS (
                SELECT
                  session_id,
                  turn_index,
                  ARRAY_CONCAT_AGG(files) AS files
                FROM `{project_id}.{BQ_DATASET}.{BQ_TABLE}`
                WHERE files IS NOT NULL AND ARRAY_LENGTH(files) > 0
                  AND session_id IN (SELECT DISTINCT session_id FROM dedup_staging)
                GROUP BY session_id, turn_index
              )
              SELECT
                st.*,
                ARRAY(
                  SELECT AS STRUCT
                    f.file_id,
                    f.file_source,
                    f.file_name,
                    f.mime_type,
                    f.byte_size,
                    f.sha256,
                    f.crc32c,
                    f.gcs_uri,
                    f.console_url
                  FROM (
                    SELECT
                      raw_f AS f,
                      ROW_NUMBER() OVER (
                        PARTITION BY COALESCE(NULLIF(raw_f.file_id, ''), NULLIF(raw_f.gcs_uri, ''), IFNULL(raw_f.file_name, ''))
                        ORDER BY ord ASC
                      ) AS file_rn
                    FROM UNNEST(ARRAY_CONCAT(st.files, IFNULL(ex.files, []))) AS raw_f WITH OFFSET AS ord
                  )
                  WHERE file_rn = 1
                  ORDER BY file_id, file_name
                ) AS merged_files
              FROM dedup_staging AS st
              LEFT JOIN existing_files AS ex
                ON ex.session_id = st.session_id AND ex.turn_index = st.turn_index
            ) AS S
            ON T.session_id = S.session_id AND T.turn_index = S.turn_index
            WHEN MATCHED AND S.harvested_at >= T.harvested_at THEN UPDATE SET
              query_id = COALESCE(NULLIF(S.query_id, ''), T.query_id),
              assist_answer_id = COALESCE(NULLIF(S.assist_answer_id, ''), T.assist_answer_id),
              engine_id = S.engine_id,
              location = S.location,
              user_iam_principal = COALESCE(NULLIF(S.user_iam_principal, ''), T.user_iam_principal),
              session_display_name = COALESCE(NULLIF(S.session_display_name, ''), T.session_display_name),
              prompt_text = COALESCE(NULLIF(S.prompt_text, ''), T.prompt_text),
              response_text = COALESCE(NULLIF(S.response_text, ''), T.response_text),
              thought_text = COALESCE(NULLIF(S.thought_text, ''), T.thought_text),
              model_name = COALESCE(NULLIF(S.model_name, ''), T.model_name),
              session_transcript_gcs_uri = COALESCE(NULLIF(S.session_transcript_gcs_uri, ''), T.session_transcript_gcs_uri),
              session_transcript_console_url = COALESCE(NULLIF(S.session_transcript_console_url, ''), T.session_transcript_console_url),
              files = S.merged_files,
              event_timestamp = COALESCE(S.event_timestamp, T.event_timestamp),
              harvested_at = S.harvested_at
            WHEN NOT MATCHED THEN INSERT (
              session_id, turn_index, query_id, assist_answer_id, engine_id, location,
              user_iam_principal, session_display_name, prompt_text, response_text,
              thought_text, model_name, session_transcript_gcs_uri,
              session_transcript_console_url, files, event_timestamp, harvested_at
            ) VALUES (
              S.session_id, S.turn_index, S.query_id, S.assist_answer_id, S.engine_id, S.location,
              S.user_iam_principal, S.session_display_name, S.prompt_text, S.response_text,
              S.thought_text, S.model_name, S.session_transcript_gcs_uri,
              S.session_transcript_console_url, S.files, S.event_timestamp, S.harvested_at
            )
        """
        def _is_retryable_bq_merge_error(status_code: int | None, detail: str) -> bool:
            low = (detail or "").lower()
            if status_code in (409, 429, 500, 503):
                return True
            return (
                "serialize access" in low
                or "concurrent update" in low
                or "too many dml" in low
                or "ratelimitexceeded" in low
            )

        try:
            max_merge_attempts = max(1, min(10, int(os.environ.get("BQ_MERGE_MAX_ATTEMPTS", "6").strip())))
        except ValueError:
            max_merge_attempts = 6

        for attempt in range(1, max_merge_attempts + 1):
            retry_err_msg = ""
            with _BQ_MERGE_LOCK:
                merge_req = urllib.request.Request(
                    merge_url,
                    data=json.dumps({"query": merge_sql, "useLegacySql": False}).encode("utf-8"),
                    headers={
                        "Authorization": f"Bearer {gcp_token}",
                        "Content-Type": "application/json",
                        "X-Goog-User-Project": project_id,
                    },
                    method="POST",
                )
                try:
                    with urllib.request.urlopen(merge_req, context=SSL_CTX) as resp:
                        merge_resp = json.loads(resp.read().decode("utf-8"))
                except urllib.error.HTTPError as e:
                    err_detail = e.read().decode("utf-8", errors="replace")[:1000]
                    if attempt < max_merge_attempts and _is_retryable_bq_merge_error(e.code, err_detail):
                        retry_err_msg = f"HTTP {e.code}: {err_detail[:220]}"
                    else:
                        raise RuntimeError(f"BigQuery MERGE HTTP {e.code}: {err_detail}") from e
                else:
                    m_job_id = merge_resp.get("jobReference", {}).get("jobId")
                    m_job_loc = merge_resp.get("jobReference", {}).get("location", "US")
                    while not merge_resp.get("jobComplete", False) and m_job_id:
                        time.sleep(0.5)
                        poll_req = urllib.request.Request(
                            f"https://bigquery.googleapis.com/bigquery/v2/projects/{project_id}/queries/{m_job_id}?location={m_job_loc}",
                            headers={"Authorization": f"Bearer {gcp_token}", "X-Goog-User-Project": project_id},
                        )
                        with urllib.request.urlopen(poll_req, context=SSL_CTX) as p_resp:
                            merge_resp = json.loads(p_resp.read().decode("utf-8"))
                    merge_errors = merge_resp.get("errors")
                    if merge_errors:
                        err_str = str(merge_errors)
                        if attempt < max_merge_attempts and _is_retryable_bq_merge_error(None, err_str):
                            retry_err_msg = err_str[:220]
                        else:
                            raise RuntimeError(f"BigQuery MERGE query failed: {merge_errors}")
                    else:
                        break

            if retry_err_msg:
                backoff_sec = min(15.0, float(2 ** (attempt - 1))) + random.uniform(0.25, 1.0)
                print(
                    f"  [*] BigQuery MERGE concurrency retry {attempt}/{max_merge_attempts - 1} "
                    f"in {backoff_sec:.2f}s ({retry_err_msg})"
                )
                time.sleep(backoff_sec)
    finally:
        # 3. Clean up per-invocation staging table via BigQuery tables.delete REST API
        try:
            del_url = f"https://bigquery.googleapis.com/bigquery/v2/projects/{project_id}/datasets/{BQ_DATASET}/tables/{staging_table}"
            del_req = urllib.request.Request(
                del_url,
                headers={"Authorization": f"Bearer {gcp_token}", "X-Goog-User-Project": project_id},
                method="DELETE",
            )
            with urllib.request.urlopen(del_req, context=SSL_CTX, timeout=10) as _:
                pass
        except Exception:
            pass

    table_ref = f"{project_id}:{BQ_DATASET}.{BQ_TABLE}"
    print(f"\n[+] Successfully merged {len(rows)} turn row(s) across {len(session_ids)} session(s) into {table_ref}!")

    purview_fail_closed = os.environ.get("PURVIEW_FAIL_CLOSED", "true").lower() == "true"
    try:
        import purview_connector
        if purview_connector.is_purview_configured():
            print("[*] Forwarding harvested turn(s) and binary attachments to Microsoft Purview eDiscovery...")
            purview_connector.forward_turns_to_purview(rows, gcp_token=gcp_token, project_id=project_id)
    except Exception as e:
        if purview_fail_closed:
            raise RuntimeError(f"Microsoft Purview eDiscovery archival failed (PURVIEW_FAIL_CLOSED=true): {e}") from e
        print(f"  [!] Microsoft Purview forwarding warning (PURVIEW_FAIL_CLOSED=false): {e}")


def clean_notebooklm_streamed_reply(text: str) -> str:
    """
    Deduplicates cumulative streaming chunks in NotebookLM Enterprise's
    GenerateFreeFormStreamed serviceTextReply field.
    """
    if not text or len(text) < 40:
        return (text or "").strip()
    prefix = text[:40]
    last_idx = text.rfind(prefix)
    if last_idx > 0:
        text = text[last_idx:]
    text = re.sub(r"(.{15,200}?)\1+$", r"\1", text.strip(), flags=re.DOTALL)
    return text.strip()


def get_location_idp_type(project_id: str, location: str) -> str:
    """
    Queries Discovery Engine `aclConfig` for `(project_id, location)` and returns
    the normalized `idpConfig.idpType` (`'GSUITE'`, `'THIRD_PARTY'`, or `''`).
    Cached for 10 minutes; fails open to `''` (unknown) so auth routing falls back cleanly.
    """
    loc = (location or "").strip().lower()
    if not project_id or loc not in DISCOVERY_ENGINE_HOSTS:
        return ""
    now = time.time()
    cache_key = (project_id, loc)
    with _ACL_CACHE_LOCK:
        cached = _ACL_IDP_TYPE_CACHE.get(cache_key)
        if cached and cached[1] > now:
            return cached[0]

    idp_type = ""
    try:
        gcp_token = get_gcp_access_token()
        host = get_discovery_engine_host(loc)
        acl_url = f"https://{host}/v1alpha/projects/{project_id}/locations/{loc}/aclConfig"
        req = urllib.request.Request(
            acl_url,
            headers={
                "Authorization": f"Bearer {gcp_token}",
                "X-Goog-User-Project": project_id,
            },
        )
        with urllib.request.urlopen(req, context=SSL_CTX, timeout=5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            idp_type = str(data.get("idpConfig", {}).get("idpType") or "").strip().upper()
    except Exception:
        idp_type = ""

    with _ACL_CACHE_LOCK:
        _ACL_IDP_TYPE_CACHE[cache_key] = (idp_type, now + 600.0)
    return idp_type


def mint_dwd_token(user_email: str, dwd_sa_email: str, project_id: str) -> str:
    """
    Keyless Google Workspace Domain-Wide Delegation (DWD) token minting via
    IAM Credentials `:signJwt` -> `oauth2.googleapis.com/token` when `DWD_SA_EMAIL` is set.
    Enforces the same ED-1 subject denylist / domain allowlist policy as WIF STS.
    """
    clean_email = (user_email or "").strip()
    if (
        not clean_email
        or len(clean_email) > 256
        or "@" not in clean_email
        or "/workforcePools/" in clean_email
        or clean_email.lower().endswith(".gserviceaccount.com")
    ):
        raise ValueError("Invalid Workspace email subject for DWD token exchange")
    _validate_sts_subject_policy(clean_email)

    cache_key = f"dwd:{dwd_sa_email}:{clean_email.lower()}"
    now = int(time.time())
    cached = _STS_TOKEN_CACHE.get(cache_key)
    if cached and cached[1] > now + 60:
        return cached[0]

    gcp_token = get_gcp_access_token()
    quoted_sa = urllib.parse.quote(dwd_sa_email.strip(), safe="")
    sign_url = f"https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/{quoted_sa}:signJwt"
    jwt_claims = {
        "iss": dwd_sa_email.strip(),
        "sub": clean_email,
        "scope": "https://www.googleapis.com/auth/discoveryengine.readwrite",
        "aud": "https://oauth2.googleapis.com/token",
        "iat": now - 60,
        "exp": now + 3600,
    }
    req = urllib.request.Request(
        sign_url,
        data=json.dumps({"payload": json.dumps(jwt_claims)}).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {gcp_token}",
            "Content-Type": "application/json",
            "X-Goog-User-Project": project_id,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, context=SSL_CTX, timeout=15) as resp:
            signed_jwt = json.loads(resp.read().decode("utf-8"))["signedJwt"]
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"DWD signJwt HTTP {e.code} for {dwd_sa_email}: {err_body}") from e

    token_body = urllib.parse.urlencode({
        "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
        "assertion": signed_jwt,
    }).encode("utf-8")
    t_req = urllib.request.Request(
        "https://oauth2.googleapis.com/token",
        data=token_body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(t_req, context=SSL_CTX, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            token = data["access_token"]
            expires_in = min(float(data.get("expires_in", 3600)), 3600.0)
            _STS_TOKEN_CACHE[cache_key] = (token, now + expires_in)
            return token
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"DWD OAuth2 token exchange HTTP {e.code} for {clean_email}: {err_body}") from e


def iter_auth_tokens_for_principal(
    principal: str,
    project_id: str,
    workforce_pool_id: str,
    location: str = "",
):
    """
    Lazily yields `(auth_mode, access_token)` pairs for dual-mode 1P Workspace DWD + WIF STS:
      - Explicit WIF principals (`principal://.../workforcePools/...`) use WIF STS only (fail-closed).
      - Plain email principals in dual-mode (`DWD_SA_EMAIL` + `WORKFORCE_POOL_ID`):
          * `locations/<loc>` with `aclConfig.idpConfig.idpType == "GSUITE"` -> tries DWD first, WIF fallback.
          * `THIRD_PARTY` or unknown location -> tries WIF first, DWD fallback on 401/403/404 or mint error.
      - Never silently falls back to the Harvester SA token when a principal is provided and minting fails.
    """
    if not principal:
        yield ("gcp", get_gcp_access_token())
        return

    dwd_sa = os.environ.get("DWD_SA_EMAIL", "").strip()
    is_explicit_wif = "/workforcePools/" in principal
    can_dwd = bool(dwd_sa and "@" in principal and not is_explicit_wif)
    can_wif = bool(workforce_pool_id)

    modes: list[str] = []
    if is_explicit_wif:
        if can_wif:
            modes = ["wif"]
    elif can_wif and can_dwd:
        idp_type = get_location_idp_type(project_id, location) if location else ""
        modes = ["dwd", "wif"] if idp_type == "GSUITE" else ["wif", "dwd"]
    elif can_wif:
        modes = ["wif"]
    elif can_dwd:
        modes = ["dwd"]
    else:
        modes = ["gcp"]

    yielded_any = False
    last_mint_err: Exception | None = None
    for idx, mode in enumerate(modes):
        try:
            if mode == "wif":
                tok = mint_sts_token(principal, project_id, workforce_pool_id)
            elif mode == "dwd":
                email = principal.split("/")[-1]
                tok = mint_dwd_token(email, dwd_sa, project_id)
            else:
                tok = get_gcp_access_token()
            yielded_any = True
            yield (mode, tok)
        except Exception as exc:
            last_mint_err = exc
            if idx < len(modes) - 1:
                print(f"  [*] Auth mode {mode.upper()} unavailable for {principal} ({exc}); trying fallback {modes[idx + 1].upper()}...")
                continue
            if not yielded_any:
                raise


def get_token_for_principal(
    principal: str,
    project_id: str,
    workforce_pool_id: str,
    location: str = "",
) -> str:
    """
    Returns the primary impersonated user token for `principal` (routing by location
    `aclConfig` when both `WORKFORCE_POOL_ID` and `DWD_SA_EMAIL` are configured).
    """
    for _mode, tok in iter_auth_tokens_for_principal(principal, project_id, workforce_pool_id, location=location):
        return tok
    raise RuntimeError(f"Could not mint an access token for principal '{principal}'")


def download_notebook_scotty_media(
    res_name: str,
    loc: str,
    token: str,
    project_id: str,
) -> tuple[bytes, str] | None:
    """
    Downloads a binary NotebookLM source or Studio media artifact (Audio Overview,
    Video Overview, Slide Deck PDF, Infographic PNG) via Discovery Engine's
    Scotty media download endpoint (`/download/v1alpha/{res_name}:download?alt=media`).
    """
    if not NOTEBOOK_CHILD_RESOURCE_RE.fullmatch((res_name or "").strip()):
        return None
    host = get_discovery_engine_host(loc)
    url = f"https://{host}/download/v1alpha/{res_name}:download?alt=media"
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {token}",
            "X-Goog-User-Project": project_id,
        },
    )
    try:
        with urllib.request.urlopen(req, context=SSL_CTX, timeout=30) as resp:
            data = resp.read()
            if not data:
                return None
            ctype = resp.headers.get("Content-Type", "application/octet-stream")
            return data, ctype
    except Exception:
        return None


def harvest_notebooklm_studio_and_notes(
    nb_name: str,
    nb_id: str,
    loc: str,
    nb_detail: dict,
    logged_note_ids: set[str],
    token: str,
    bucket_name: str,
    project_id: str,
) -> list[dict]:
    """
    Discovers and archives all 12 NotebookLM Studio modalities:
      - Audio Overviews (.wav)
      - Video Overviews (.mp4)
      - Slide Decks (.pdf / .json)
      - Infographics (.png)
      - Flashcards, Quizzes, Mind Maps (.json)
      - Reports, Briefing Docs, Study Guides, FAQs, Timelines, Studio Notes (.md)
    Uploads each artifact to gs://{bucket_name}/notebooks/{loc}/{nb_id}/studio/
    and returns structured studio artifact records.
    """
    parse_notebook_resource(nb_name)
    host = get_discovery_engine_host(loc)
    studio_records: list[dict] = []
    seen_ids: set[str] = set()

    # 1. Check audioOverview embedded on the notebook resource
    audio_ov = nb_detail.get("audioOverview")
    if isinstance(audio_ov, dict) and (audio_ov.get("name") or audio_ov.get("audioOverviewId") or audio_ov.get("status")):
        ao_name = audio_ov.get("name") or f"{nb_name}/audioOverviews/default"
        ao_id = audio_ov.get("audioOverviewId") or ao_name.split("/")[-1] or "audio_overview"
        seen_ids.add(ao_id)
        dl = download_notebook_scotty_media(ao_name, loc, token, project_id)
        if dl:
            raw_bytes, dl_mime = dl
            mime_type, ext = detect_mime_and_extension(dl_mime or "audio/wav", raw_bytes)
        else:
            raw_bytes = json.dumps(audio_ov, indent=2).encode("utf-8")
            mime_type, ext = "application/json", ".json"
        gcs_path = f"notebooks/{loc}/{nb_id}/studio/{ao_id}{ext}"
        gcs_uri, console_url = upload_bytes_to_gcs(raw_bytes, gcs_path, bucket_name, project_id, mime_type)
        studio_records.append({
            "artifact_id": ao_id,
            "modality": "AUDIO_OVERVIEW",
            "title": audio_ov.get("title") or "Audio Overview",
            "state": audio_ov.get("status") or "COMPLETED",
            "mime_type": mime_type,
            "byte_size": len(raw_bytes),
            "sha256": hashlib.sha256(raw_bytes).hexdigest(),
            "crc32c": compute_crc32c_base64(raw_bytes),
            "gcs_uri": gcs_uri,
            "console_url": console_url,
            "extracted_text": audio_ov.get("transcript") or "",
            "created_at": audio_ov.get("createTime") or "",
        })

    # 2. ListArtifacts on the notebook (with nextPageToken pagination)
    raw_artifacts: list[dict] = []
    art_page_token = ""
    for _ in range(50):
        list_url = f"https://{host}/v1alpha/{nb_name}/artifacts?pageSize=100"
        if art_page_token:
            list_url += f"&pageToken={urllib.parse.quote(art_page_token, safe='')}"
        try:
            req = urllib.request.Request(
                list_url,
                headers={"Authorization": f"Bearer {token}", "X-Goog-User-Project": project_id},
            )
            resp_data = json.loads(urllib.request.urlopen(req, context=SSL_CTX, timeout=15).read().decode("utf-8"))
            raw_artifacts.extend(resp_data.get("artifacts", []))
            art_page_token = resp_data.get("nextPageToken", "")
            if not art_page_token:
                break
        except Exception:
            break

    for art in raw_artifacts:
        art_name = art.get("name", "")
        art_id = art.get("artifactId") or art_name.split("/")[-1]
        if not art_id or art_id in seen_ids:
            continue
        seen_ids.add(art_id)

        art_detail = art
        if art_name and NOTEBOOK_CHILD_RESOURCE_RE.fullmatch(art_name):
            try:
                g_req = urllib.request.Request(
                    f"https://{host}/v1alpha/{art_name}",
                    headers={"Authorization": f"Bearer {token}", "X-Goog-User-Project": project_id},
                )
                art_detail = json.loads(urllib.request.urlopen(g_req, context=SSL_CTX, timeout=15).read().decode("utf-8"))
            except Exception:
                pass

        art_type = (art_detail.get("artifactType") or art_detail.get("type") or "REPORT").upper()
        title = art_detail.get("title") or art_detail.get("displayName") or f"Studio {art_type.title()} ({art_id[:8]})"
        state = art_detail.get("state") or "COMPLETED"
        created_at = art_detail.get("createTime") or ""

        # Try binary download via Scotty first for media artifacts
        dl = download_notebook_scotty_media(art_name, loc, token, project_id) if art_name else None
        extracted_text = ""
        if dl:
            raw_bytes, dl_mime = dl
            mime_type, ext = detect_mime_and_extension(dl_mime, raw_bytes, title)
        else:
            # Extract text or JSON representation from artifact payload
            extracted_text = (
                art_detail.get("markdown")
                or art_detail.get("text")
                or art_detail.get("report", {}).get("markdown", "")
                or json.dumps(art_detail, indent=2)
            )
            if art_type in ("FLASHCARDS", "QUIZ", "MIND_MAP"):
                raw_bytes = json.dumps(art_detail, indent=2).encode("utf-8")
                mime_type, ext = "application/json", ".json"
            else:
                raw_bytes = extracted_text.encode("utf-8")
                mime_type, ext = "text/markdown", ".md"

        art_sha = hashlib.sha256(raw_bytes).hexdigest()
        gcs_path = f"notebooks/{loc}/{nb_id}/studio/{art_id}_{art_sha[:12]}{ext}"
        gcs_uri, console_url = upload_bytes_to_gcs(raw_bytes, gcs_path, bucket_name, project_id, mime_type)
        studio_records.append({
            "artifact_id": f"{art_id}:{art_sha[:12]}",
            "modality": art_type,
            "title": title,
            "state": state,
            "mime_type": mime_type,
            "byte_size": len(raw_bytes),
            "sha256": art_sha,
            "crc32c": compute_crc32c_base64(raw_bytes),
            "gcs_uri": gcs_uri,
            "console_url": console_url,
            "extracted_text": extracted_text if extracted_text else "",
            "created_at": created_at,
        })

    # 3. BatchGetNotes for any discovered note IDs (chunked in batches of 50 to avoid HTTP 414)
    if logged_note_ids:
        note_names = [
            f"{nb_name}/notes/{nid}"
            for nid in sorted(logged_note_ids)
            if re.fullmatch(r"[A-Za-z0-9_-]{1,128}", nid or "")
        ]
        for chunk_start in range(0, len(note_names), 50):
            chunk = note_names[chunk_start : chunk_start + 50]
            q_params = "&".join(f"names={urllib.parse.quote(n, safe='/')}" for n in chunk)
            notes_url = f"https://{host}/v1alpha/{nb_name}/notes:batchGet?{q_params}"
            try:
                n_req = urllib.request.Request(
                    notes_url,
                    headers={"Authorization": f"Bearer {token}", "X-Goog-User-Project": project_id},
                )
                n_resp = json.loads(urllib.request.urlopen(n_req, context=SSL_CTX, timeout=15).read().decode("utf-8"))
                for note in n_resp.get("notes", []):
                    if not isinstance(note, dict):
                        continue
                    nid = note.get("noteId") or note.get("name", "").split("/")[-1]
                    if not nid or nid in seen_ids:
                        continue
                    seen_ids.add(nid)
                    ntitle = note.get("title") or f"Studio Note ({nid[:8]})"
                    ncontent = note.get("content") or note.get("text") or json.dumps(note, indent=2)
                    raw_bytes = ncontent.encode("utf-8")
                    note_sha = hashlib.sha256(raw_bytes).hexdigest()
                    gcs_path = f"notebooks/{loc}/{nb_id}/studio/note_{nid}_{note_sha[:12]}.md"
                    gcs_uri, console_url = upload_bytes_to_gcs(raw_bytes, gcs_path, bucket_name, project_id, "text/markdown")
                    studio_records.append({
                        "artifact_id": f"{nid}:{note_sha[:12]}",
                        "modality": "STUDIO_NOTE",
                        "title": ntitle,
                        "state": "COMPLETED",
                        "mime_type": "text/markdown",
                        "byte_size": len(raw_bytes),
                        "sha256": note_sha,
                        "crc32c": compute_crc32c_base64(raw_bytes),
                        "gcs_uri": gcs_uri,
                        "console_url": console_url,
                        "extracted_text": ncontent,
                        "created_at": note.get("createTime") or "",
                    })
            except Exception:
                pass

    return studio_records


def compute_immutable_notebook_turn_index(ts_str: str, unique_key: str) -> int:
    """
    Computes a deterministic, immutable, chronologically ordered INT64 turn_index (>= 1)
    for NotebookLM log-sourced turns that fits well within JS Number.MAX_SAFE_INTEGER (9.007e15).
    Prevents rolling 30-day Cloud Logging windows from re-numbering newer turns back to 1
    and overwriting historical legal-hold turns in BigQuery or Purview (mitigates ED-2).
    """
    epoch_ms = 0
    raw_ts = (ts_str or "").strip()
    if raw_ts:
        try:
            norm = raw_ts[:-1] + "+00:00" if raw_ts.endswith("Z") else raw_ts
            dt = datetime.datetime.fromisoformat(norm)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=datetime.timezone.utc)
            epoch_ms = max(0, int(dt.timestamp() * 1000))
        except Exception:
            epoch_ms = 0
    digest_num = int.from_bytes(
        hashlib.sha256(f"{raw_ts}|{unique_key}".encode("utf-8")).digest()[:6],
        "big",
    )
    if epoch_ms > 0:
        return (epoch_ms * 100) + (digest_num % 100)
    return max(1, digest_num % 9_000_000_000_000_000)


def harvest_notebooklm_enterprise(
    project_id: str,
    workforce_pool_id: str,
    bucket_name: str,
    hours: int = 720,
    known_principals: set[str] | None = None,
    target_notebook_id: str | None = None,
) -> list[dict]:
    """
    Harvests NotebookLM Enterprise activity, sources, and 12-modality Studio artifacts
    across global, us, and eu.
    """
    print("\n======================================================================")
    print("Harvesting NotebookLM Enterprise (Prompts, Responses, Sources & Studio)")
    print("======================================================================")
    cutoff = (
        datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours)
    ).strftime("%Y-%m-%dT%H:%M:%SZ")

    log_filter = (
        f'logName="projects/{project_id}/logs/discoveryengine.googleapis.com%2Fnotebooklm_enterprise_user_activity" '
        f'AND timestamp>="{cutoff}"'
    )
    entries = read_cloud_logging_entries(project_id, log_filter, page_size=500)
    print(f"Found {len(entries)} log entries in notebooklm_enterprise_user_activity.")

    notebooks: dict[str, dict] = {}
    principals_to_probe: set[str] = set(known_principals or set())

    for entry in reversed(entries):
        jp = entry.get("jsonPayload", {})
        meta = jp.get("logMetadata", {})
        method = meta.get("methodName", "")
        raw_principal = jp.get("userIamPrincipal", "")
        user_principal = "" if raw_principal == "<elided>" else raw_principal
        ts = entry.get("timestamp") or meta.get("timestamp")
        insert_id = entry.get("insertId", "")

        if user_principal and not target_notebook_id:
            principals_to_probe.add(user_principal)

        raw_res_name = (
            meta.get("name")
            or jp.get("request", {}).get("name")
            or jp.get("request", {}).get("parent")
            or jp.get("response", {}).get("name")
            or ""
        )
        if "/notebooks/" not in raw_res_name:
            continue
        nb_name = (
            raw_res_name.split("/sources/")[0]
            .split("/audioOverviews/")[0]
            .split("/artifacts/")[0]
            .split("/notes/")[0]
        )
        try:
            loc, nb_id = parse_notebook_resource(nb_name)
        except ValueError as e:
            print(f"  [!] Skipping invalid notebook resource in log: {e}")
            continue
        if target_notebook_id and nb_id != target_notebook_id:
            continue

        nb_info = notebooks.setdefault(nb_id, {
            "notebook_id": nb_id,
            "notebook_name": nb_name,
            "location": loc,
            "user_iam_principal": user_principal,
            "title": jp.get("response", {}).get("title", ""),
            "chat_turns": [],
            "logged_sources": {},
            "logged_note_ids": set(),
            "latest_timestamp": ts,
        })
        if user_principal and not nb_info["user_iam_principal"]:
            nb_info["user_iam_principal"] = user_principal
        if jp.get("response", {}).get("title") and not nb_info["title"]:
            nb_info["title"] = jp["response"]["title"]
        if ts:
            nb_info["latest_timestamp"] = ts

        if "/notes/" in raw_res_name:
            nid = raw_res_name.split("/notes/")[1].split("/")[0]
            if nid:
                nb_info["logged_note_ids"].add(nid)

        if method == "GenerateFreeFormStreamed":
            user_query = jp.get("request", {}).get("userQuery", "")
            raw_reply = jp.get("serviceTextReply", "")
            clean_reply = clean_notebooklm_streamed_reply(raw_reply)
            nb_info["chat_turns"].append({
                "query_id": insert_id or f"nb-turn-{len(nb_info['chat_turns']) + 1}",
                "log_insert_id": insert_id,
                "receive_timestamp": entry.get("receiveTimestamp") or ts or "",
                "provenance": "UNVERIFIED_CLOUD_LOGGING_ENTRY",
                "user_principal": user_principal or nb_info["user_iam_principal"],
                "prompt_text": user_query,
                "response_text": clean_reply,
                "timestamp": ts,
            })
        elif method == "BatchCreateSources":
            for s in jp.get("response", {}).get("sources", []):
                sid = s.get("sourceId", {}).get("id") or s.get("name", "").split("/")[-1]
                if sid:
                    nb_info["logged_sources"][sid] = {
                        "source_id": sid,
                        "title": s.get("title", f"source_{sid}"),
                        "name": s.get("name", ""),
                        "added_timestamp": ts,
                    }
            status_msg = jp.get("status", {}).get("message", "")
            if status_msg and "url:" in status_msg:
                nb_info["chat_turns"].append({
                    "query_id": insert_id or "nb-src-error",
                    "log_insert_id": insert_id,
                    "receive_timestamp": entry.get("receiveTimestamp") or ts or "",
                    "provenance": "UNVERIFIED_CLOUD_LOGGING_ENTRY",
                    "user_principal": user_principal or nb_info["user_iam_principal"],
                    "prompt_text": f"[NotebookLM BatchCreateSources Failed Ingestion] {status_msg.splitlines()[0]}",
                    "response_text": status_msg,
                    "timestamp": ts,
                })

    for principal in sorted(principals_to_probe):
        if target_notebook_id:
            break
        for loc in ["global", "us", "eu"]:
            host = get_discovery_engine_host(loc)
            try:
                for _auth_mode, tok in iter_auth_tokens_for_principal(
                    principal, project_id, workforce_pool_id, location=loc
                ):
                    nb_page_token = ""
                    loc_auth_ok = False
                    for _ in range(25):
                        url = (
                            f"https://{host}/v1alpha/"
                            f"projects/{project_id}/locations/{loc}/notebooks:listRecentlyViewed?pageSize=100"
                        )
                        if nb_page_token:
                            url += f"&pageToken={urllib.parse.quote(nb_page_token, safe='')}"
                        req = urllib.request.Request(
                            url,
                            headers={"Authorization": f"Bearer {tok}", "X-Goog-User-Project": project_id},
                        )
                        try:
                            resp = json.loads(urllib.request.urlopen(req, context=SSL_CTX).read().decode("utf-8"))
                            loc_auth_ok = True
                            for nb in resp.get("notebooks", []):
                                nb_id = nb.get("notebookId") or nb.get("name", "").split("/")[-1]
                                if not nb_id or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", nb_id):
                                    continue
                                candidate_nb_name = nb.get("name", f"projects/{project_id}/locations/{loc}/notebooks/{nb_id}")
                                try:
                                    parse_notebook_resource(candidate_nb_name)
                                except ValueError:
                                    continue
                                nb_info = notebooks.setdefault(nb_id, {
                                    "notebook_id": nb_id,
                                    "notebook_name": candidate_nb_name,
                                    "location": loc,
                                    "user_iam_principal": principal,
                                    "title": nb.get("title", ""),
                                    "chat_turns": [],
                                    "logged_sources": {},
                                    "logged_note_ids": set(),
                                    "latest_timestamp": nb.get("metadata", {}).get("lastViewed") or nb.get("metadata", {}).get("createTime"),
                                })
                                if nb.get("title") and not nb_info["title"]:
                                    nb_info["title"] = nb["title"]
                            nb_page_token = resp.get("nextPageToken", "")
                            if not nb_page_token:
                                break
                        except Exception:
                            break
                    if loc_auth_ok:
                        break
            except Exception:
                continue

    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    bq_rows: list[dict] = []

    for nb_id, nb_info in notebooks.items():
        loc = nb_info["location"]
        nb_name = nb_info["notebook_name"]
        try:
            parse_notebook_resource(nb_name)
            host = get_discovery_engine_host(loc)
        except ValueError as e:
            print(f"  [!] Skipping invalid notebook {nb_name}: {e}")
            continue
        principal = nb_info["user_iam_principal"]
        tok = ""

        nb_detail = {}
        nb_url = f"https://{host}/v1alpha/{nb_name}"
        candidate_principal_names: list[str] = []
        if principal:
            candidate_principal_names.append(principal)
        for fp in FALLBACK_PRINCIPALS:
            if fp not in candidate_principal_names:
                candidate_principal_names.append(fp)

        last_nb_err = None
        verified_owner_principal = principal
        for c_princ in candidate_principal_names:
            try:
                for auth_mode, c_tok in iter_auth_tokens_for_principal(c_princ, project_id, workforce_pool_id, location=loc):
                    try:
                        req = urllib.request.Request(
                            nb_url,
                            headers={"Authorization": f"Bearer {c_tok}", "X-Goog-User-Project": project_id},
                        )
                        nb_detail = json.loads(urllib.request.urlopen(req, context=SSL_CTX).read().decode("utf-8"))
                        tok = c_tok
                        verified_owner_principal = c_princ
                        print(f"  [*] Authenticated notebook {nb_id} ({loc}) via {auth_mode.upper()}")
                        break
                    except Exception as e:
                        last_nb_err = e
                        continue
            except Exception as e:
                last_nb_err = e
                continue
            if nb_detail:
                break
        if not nb_detail:
            # Mitigates H1: Reject unverified NotebookLM log entries if notebooks.get cannot confirm ownership/existence
            print(f"  [!] Skipping unverified notebook {nb_id} ({loc}): could not confirm via notebooks.get ({last_nb_err})")
            continue

        principal = verified_owner_principal
        # Mitigates H1 residual: Filter out any log-sourced chat turns claiming a different userIamPrincipal
        # than the API-verified notebook owner (`verified_owner_principal`).
        verified_chat_turns: list[dict] = []
        for ct in nb_info["chat_turns"]:
            turn_princ = ct.get("user_principal") or ""
            if turn_princ and principal and turn_princ != principal:
                print(
                    f"  [!] Skipping NotebookLM turn {ct.get('query_id')} on {nb_id}: "
                    f"log userIamPrincipal '{turn_princ}' does not match verified owner '{principal}'"
                )
                continue
            ct["user_principal"] = principal
            verified_chat_turns.append(ct)
        nb_info["chat_turns"] = verified_chat_turns

        title = nb_detail.get("title") or nb_info.get("title") or f"Untitled Notebook ({nb_id[:8]})"
        create_time = nb_detail.get("metadata", {}).get("createTime") or nb_info.get("latest_timestamp") or now_iso

        enriched_sources: list[dict] = []
        raw_sources = nb_detail.get("sources", [])
        seen_source_ids: set[str] = set()
        for src in raw_sources:
            sname = src.get("name", "")
            sid = src.get("sourceId", {}).get("id") or sname.split("/")[-1]
            seen_source_ids.add(sid)
            s_detail = src
            if sname and NOTEBOOK_CHILD_RESOURCE_RE.fullmatch(sname):
                try:
                    s_url = f"https://{host}/v1alpha/{sname}"
                    s_req = urllib.request.Request(
                        s_url,
                        headers={"Authorization": f"Bearer {tok}", "X-Goog-User-Project": project_id},
                    )
                    s_detail = json.loads(urllib.request.urlopen(s_req, context=SSL_CTX).read().decode("utf-8"))
                except Exception:
                    pass
            enriched_sources.append(s_detail)

        for sid, lsrc in nb_info["logged_sources"].items():
            if sid not in seen_source_ids:
                enriched_sources.append({
                    "sourceId": {"id": sid},
                    "title": lsrc["title"],
                    "name": lsrc["name"],
                    "metadata": {"sourceAddedTimestamp": lsrc["added_timestamp"]},
                })

        studio_artifacts = harvest_notebooklm_studio_and_notes(
            nb_name=nb_name,
            nb_id=nb_id,
            loc=loc,
            nb_detail=nb_detail,
            logged_note_ids=nb_info.get("logged_note_ids", set()),
            token=tok,
            bucket_name=bucket_name,
            project_id=project_id,
        )

        archive_payload = {
            "notebook_id": nb_id,
            "notebook_name": nb_name,
            "location": loc,
            "user_iam_principal": principal,
            "title": title,
            "notebook_resource": nb_detail,
            "enriched_sources": enriched_sources,
            "studio_artifacts": studio_artifacts,
            "chat_turns": nb_info["chat_turns"],
            "harvested_at": now_iso,
        }
        archive_bytes = json.dumps(archive_payload, indent=2).encode("utf-8")
        archive_sha256 = hashlib.sha256(archive_bytes).hexdigest()
        archive_crc32c = compute_crc32c_base64(archive_bytes)
        gcs_path = f"notebooks/{loc}/{nb_id}/notebook_archive_{archive_sha256[:16]}.json"
        archive_gcs_uri, archive_console_url = upload_bytes_to_gcs(
            archive_bytes, gcs_path, bucket_name, project_id, "application/json"
        )
        print(
            f"  [+] Archived NotebookLM '{title}' ({nb_id}, {loc}, User: {principal}, "
            f"{len(enriched_sources)} sources, {len(studio_artifacts)} studio artifacts, "
            f"{len(nb_info['chat_turns'])} chat turns) -> {archive_gcs_uri}"
        )

        nb_files: list[dict] = []
        source_titles: list[str] = []
        for s in enriched_sources:
            sid = s.get("sourceId", {}).get("id") or s.get("name", "").split("/")[-1] or "source"
            stitle = s.get("title") or f"notebook_source_{sid}"
            source_titles.append(stitle)
            smeta = s.get("metadata", {})
            words = int(smeta.get("wordCount") or 0)
            tokens = int(smeta.get("tokenCount") or 0)
            nb_files.append({
                "file_id": sid,
                "file_source": "NOTEBOOK_SOURCE",
                "file_name": stitle,
                "mime_type": f"application/x-notebooklm-source ({words} words, {tokens} tokens)",
                "byte_size": words if words > 0 else len(archive_bytes),
                "sha256": archive_sha256,
                "crc32c": archive_crc32c,
                "gcs_uri": archive_gcs_uri,
                "console_url": archive_console_url,
            })

        for st_art in studio_artifacts:
            nb_files.append({
                "file_id": st_art["artifact_id"],
                "file_source": "NOTEBOOK_STUDIO",
                "file_name": f"[{st_art['modality']}] {st_art['title']}",
                "mime_type": st_art["mime_type"],
                "byte_size": st_art["byte_size"],
                "sha256": st_art["sha256"],
                "crc32c": st_art["crc32c"],
                "gcs_uri": st_art["gcs_uri"],
                "console_url": st_art["console_url"],
            })

        engine_label = f"notebooklm-enterprise-{loc}"
        display_label = f"[NotebookLM] {title}"
        thought_summary = (
            f"NotebookLM Enterprise grounded over {len(enriched_sources)} source(s): "
            + (", ".join(source_titles) if source_titles else "No sources attached")
        )

        # Always emit a dedicated immutable turn_index = 0 inventory row for NotebookLM sources & Studio
        # artifacts so new chat turns (which receive immutable timestamp+hash turn_index >= 1) never
        # overwrite Turn 1 or wipe historical source/Studio manifests after 30 days (mitigates ED-2).
        if enriched_sources or studio_artifacts or title or nb_info["chat_turns"]:
            inv_qid = f"nb-inventory-{nb_id}"
            bq_rows.append({
                "session_id": nb_id,
                "turn_index": 0,
                "query_id": inv_qid,
                "assist_answer_id": inv_qid,
                "engine_id": engine_label,
                "location": loc,
                "user_iam_principal": principal,
                "session_display_name": display_label,
                "prompt_text": f"[NotebookLM Notebook & Source Inventory] Title: {title}",
                "response_text": (
                    f"Notebook '{title}' ({nb_id}) contains {len(enriched_sources)} source(s): "
                    + (", ".join(source_titles) if source_titles else "None")
                ),
                "thought_text": thought_summary,
                "model_name": "notebooklm-enterprise",
                "session_transcript_gcs_uri": archive_gcs_uri,
                "session_transcript_console_url": archive_console_url,
                "files": nb_files,
                "event_timestamp": create_time or now_iso,
                "harvested_at": now_iso,
            })

        used_nb_turn_indices: set[int] = {0}
        for ct in nb_info["chat_turns"]:
            turn_ts_val = ct.get("timestamp") or ct.get("receive_timestamp") or create_time or now_iso
            unique_turn_key = ct.get("log_insert_id") or ct.get("query_id") or ct.get("prompt_text", "")
            immutable_idx = compute_immutable_notebook_turn_index(turn_ts_val, unique_turn_key)
            while immutable_idx in used_nb_turn_indices:
                immutable_idx += 1
            used_nb_turn_indices.add(immutable_idx)

            provenance_note = (
                f"[PROVENANCE: UNVERIFIED_LOG_SOURCED_TURN | log_insert_id={ct.get('log_insert_id') or 'none'} "
                f"| receive_timestamp={ct.get('receive_timestamp') or 'unknown'}]\n{thought_summary}"
            )
            bq_rows.append({
                "session_id": nb_id,
                "turn_index": immutable_idx,
                "query_id": ct["query_id"],
                "assist_answer_id": ct["query_id"],
                "engine_id": engine_label,
                "location": loc,
                "user_iam_principal": principal,
                "session_display_name": display_label,
                "prompt_text": ct["prompt_text"],
                "response_text": ct["response_text"],
                "thought_text": provenance_note,
                "model_name": "notebooklm-enterprise",
                "session_transcript_gcs_uri": archive_gcs_uri,
                "session_transcript_console_url": archive_console_url,
                "files": [],
                "event_timestamp": turn_ts_val,
                "harvested_at": now_iso,
            })

    return bq_rows


def harvest_antigravity_devtools(
    project_id: str,
    bucket_name: str,
    hours: int = 720,
    target_trajectory_id: str | None = None,
    seed_entries: list[dict] | None = None,
) -> list[dict]:
    """
    Harvests AI Developer Tools (Antigravity / Business AI Code `businessaicode.googleapis.com`)
    compliance logs (`inference_request`, `inference_response`, `client_telemetry`) from Cloud Logging,
    pairs requests and responses by `labels.request_id`, groups conversations by `labels.trajectory_id`,
    archives the full JSON trajectory transcript to GCS (`devtools/{location}/{trajectory_id}/...`),
    and emits normalized `conversation_turns` rows for BigQuery, the Compliance Review Portal,
    and Microsoft Purview eDiscovery.
    """
    print("\n======================================================================")
    print("Harvesting AI Developer Tools / Antigravity (businessaicode.googleapis.com)")
    print("======================================================================")
    cutoff = (
        datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours)
    ).strftime("%Y-%m-%dT%H:%M:%SZ")

    log_filter = (
        f'resource.type="businessaicode.googleapis.com/BAICInstance" '
        f'AND (logName="projects/{project_id}/logs/businessaicode.googleapis.com%2Finference_request" '
        f'OR logName="projects/{project_id}/logs/businessaicode.googleapis.com%2Finference_response" '
        f'OR logName="projects/{project_id}/logs/businessaicode.googleapis.com%2Fclient_telemetry") '
        f'AND timestamp>="{cutoff}"'
    )
    if target_trajectory_id and re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", target_trajectory_id):
        log_filter += f' AND labels.trajectory_id="{target_trajectory_id}"'

    entries = read_cloud_logging_entries(project_id, log_filter, page_size=500)
    if target_trajectory_id and len(entries) < 2:
        time.sleep(2.5)
        entries = read_cloud_logging_entries(project_id, log_filter, page_size=500)
    if seed_entries:
        seen_insert_ids = {e.get("insertId") for e in entries if isinstance(e, dict) and e.get("insertId")}
        for se in seed_entries:
            if isinstance(se, dict) and se.get("insertId") not in seen_insert_ids:
                entries.append(se)
    print(f"Found {len(entries)} log entries in businessaicode.googleapis.com.")
    if not entries:
        return []

    trajectories: dict[str, dict] = {}

    for entry in reversed(entries):
        log_name = entry.get("logName", "")
        labels = entry.get("labels") if isinstance(entry.get("labels"), dict) else {}
        res_labels = (
            entry.get("resource", {}).get("labels", {})
            if isinstance(entry.get("resource"), dict)
            else {}
        )
        jp = entry.get("jsonPayload") if isinstance(entry.get("jsonPayload"), dict) else {}
        ts = entry.get("timestamp") or entry.get("receiveTimestamp") or ""
        insert_id = entry.get("insertId", "")

        req_id = str(labels.get("request_id") or insert_id or "").strip()
        prompt_id = str(labels.get("prompt_id") or req_id).strip()
        raw_traj_id = str(labels.get("trajectory_id") or req_id or insert_id).strip()
        traj_id = re.sub(r"[^A-Za-z0-9._-]", "_", raw_traj_id)[:128] or "antigravity-session"
        if target_trajectory_id and raw_traj_id != target_trajectory_id and traj_id != target_trajectory_id:
            continue

        loc = str(res_labels.get("location") or "global").strip()
        user_id = str(labels.get("user_id") or "").strip()
        if user_id.startswith("user:"):
            user_principal = user_id[5:].strip()
        elif user_id == "unknown":
            user_principal = ""
        else:
            user_principal = user_id

        client_name = str(labels.get("client_name") or "antigravity_cli").strip()
        client_version = str(labels.get("client_version") or "unknown").strip()
        model_label = str(labels.get("model") or jp.get("experience") or "gemini").strip()
        model_provider = str(labels.get("model_provider") or "Google").strip()
        experience = str(jp.get("experience") or model_label).strip()

        t_info = trajectories.setdefault(traj_id, {
            "trajectory_id": traj_id,
            "location": loc,
            "user_iam_principal": user_principal,
            "client_name": client_name,
            "client_version": client_version,
            "requests": {},
            "client_events": [],
            "raw_entries": [],
            "latest_timestamp": ts,
        })
        if user_principal and not t_info["user_iam_principal"]:
            t_info["user_iam_principal"] = user_principal
        if client_name and client_name != "unknown":
            t_info["client_name"] = client_name
        if client_version and client_version != "unknown":
            t_info["client_version"] = client_version
        if ts:
            t_info["latest_timestamp"] = ts

        t_info["raw_entries"].append(entry)

        if log_name.endswith("%2Fclient_telemetry"):
            t_info["client_events"].append({
                "insert_id": insert_id,
                "timestamp": ts,
                "request_id": req_id,
                "prompt_id": prompt_id,
                "event_type": jp.get("eventType", ""),
                "metadata": jp.get("metadata", {}),
            })
            continue

        if not req_id:
            continue

        turn_rec = t_info["requests"].setdefault(req_id, {
            "request_id": req_id,
            "prompt_id": prompt_id,
            "timestamp": ts,
            "user_principal": user_principal or t_info["user_iam_principal"],
            "client_name": client_name,
            "client_version": client_version,
            "model": model_label,
            "model_provider": model_provider,
            "experience": experience,
            "prompt_text": "",
            "conversation_history": [],
            "response_text": "",
            "metadata": {},
            "request_insert_id": "",
            "response_insert_id": "",
        })
        if ts and (not turn_rec["timestamp"] or ts < turn_rec["timestamp"]):
            turn_rec["timestamp"] = ts
        if user_principal and not turn_rec["user_principal"]:
            turn_rec["user_principal"] = user_principal
        if model_label and model_label != "unknown":
            turn_rec["model"] = model_label
        if experience:
            turn_rec["experience"] = experience

        if log_name.endswith("%2Finference_request"):
            turn_rec["request_insert_id"] = insert_id
            msgs = jp.get("input", {}).get("messages", [])
            if isinstance(msgs, list):
                turn_rec["conversation_history"] = msgs
                user_msgs = [
                    str(m.get("content") or "").strip()
                    for m in msgs
                    if isinstance(m, dict)
                    and str(m.get("author") or "").upper() == "USER"
                    and str(m.get("content") or "").strip()
                ]
                if user_msgs:
                    turn_rec["prompt_text"] = user_msgs[-1]
                elif msgs:
                    last_m = msgs[-1]
                    if isinstance(last_m, dict):
                        turn_rec["prompt_text"] = str(last_m.get("content") or "").strip()
            if jp.get("metadata") and not turn_rec["metadata"]:
                turn_rec["metadata"] = jp.get("metadata", {})

        elif log_name.endswith("%2Finference_response"):
            turn_rec["response_insert_id"] = insert_id
            if jp.get("metadata"):
                turn_rec["metadata"] = jp.get("metadata", {})
            cands = jp.get("output", {}).get("candidates", [])
            resp_parts: list[str] = []
            if isinstance(cands, list):
                for cand in cands:
                    if not isinstance(cand, dict):
                        continue
                    for m in cand.get("messages", []) or []:
                        if isinstance(m, dict) and m.get("content"):
                            resp_parts.append(str(m["content"]))
            if resp_parts:
                turn_rec["response_text"] = "\n".join(resp_parts).strip()

    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    bq_rows: list[dict] = []

    for traj_id, t_info in trajectories.items():
        loc = t_info["location"]
        principal = t_info["user_iam_principal"] or "unknown"
        client_name = t_info["client_name"]
        client_version = t_info["client_version"]

        sorted_turns = sorted(
            t_info["requests"].values(),
            key=lambda r: (r.get("timestamp") or "", r.get("request_id") or ""),
        )
        if not sorted_turns:
            continue

        first_prompt = next(
            (t["prompt_text"] for t in sorted_turns if t.get("prompt_text")),
            traj_id,
        )
        short_title = first_prompt.splitlines()[0][:72].strip() if first_prompt else traj_id
        display_name = f"[Antigravity] {short_title}"
        engine_id = f"antigravity-devtools-{loc}"

        archive_payload = {
            "trajectory_id": traj_id,
            "location": loc,
            "user_iam_principal": principal,
            "client_name": client_name,
            "client_version": client_version,
            "turns": sorted_turns,
            "client_telemetry_events": t_info["client_events"],
            "harvested_at": now_iso,
        }
        archive_bytes = json.dumps(archive_payload, indent=2).encode("utf-8")
        archive_sha256 = hashlib.sha256(archive_bytes).hexdigest()
        gcs_path = f"devtools/{loc}/{traj_id}/antigravity_transcript_{archive_sha256[:16]}.json"
        archive_gcs_uri, archive_console_url = upload_bytes_to_gcs(
            archive_bytes, gcs_path, bucket_name, project_id, "application/json"
        )
        print(
            f"  [+] Archived Antigravity Trajectory '{short_title}' ({traj_id}, {loc}, "
            f"User: {principal}, Client: {client_name}@{client_version}, "
            f"{len(sorted_turns)} inference turn(s)) -> {archive_gcs_uri}"
        )

        used_indices: set[int] = set()
        for idx, t in enumerate(sorted_turns, start=1):
            turn_ts = t.get("timestamp") or t_info["latest_timestamp"] or now_iso
            req_id = t.get("request_id") or f"{traj_id}-turn-{idx}"
            immutable_idx = compute_immutable_notebook_turn_index(turn_ts, req_id)
            while immutable_idx in used_indices:
                immutable_idx += 1
            used_indices.add(immutable_idx)

            meta = t.get("metadata") if isinstance(t.get("metadata"), dict) else {}
            prompt_toks = meta.get("promptTokenCount") or "0"
            cand_toks = meta.get("candidatesTokenCount") or "0"
            thought_toks = meta.get("thoughtsTokenCount") or "0"
            cached_toks = meta.get("cachedContentTokenCount") or "0"
            total_toks = meta.get("totalTokenCount") or "0"
            quota_type = meta.get("quotaType") or "REGULAR_QUOTA"

            telemetry_summary = (
                f"Antigravity AI Developer Tools Telemetry\n"
                f"• Client: {t.get('client_name')} (v{t.get('client_version')})\n"
                f"• Experience / Model: {t.get('experience')} -> {t.get('model')} ({t.get('model_provider')})\n"
                f"• Trajectory ID: {traj_id} | Prompt ID: {t.get('prompt_id')} | Request ID: {req_id}\n"
                f"• Token Breakdown: total={total_toks} (prompt={prompt_toks}, output={cand_toks}, "
                f"thoughts={thought_toks}, cached={cached_toks}) | Quota Pool: {quota_type}"
            )
            if t_info["client_events"]:
                ev_types = [
                    f"{ev.get('event_type')} ({ev.get('metadata', {}).get('interactionOutcome', 'RECORDED')})"
                    for ev in t_info["client_events"]
                ]
                telemetry_summary += f"\n• Client Telemetry Events: {', '.join(ev_types)}"

            model_tag = f"antigravity:{t.get('client_name')}:{t.get('model')}"
            bq_rows.append({
                "session_id": traj_id,
                "turn_index": immutable_idx,
                "query_id": t.get("prompt_id") or req_id,
                "assist_answer_id": req_id,
                "engine_id": engine_id,
                "location": loc,
                "user_iam_principal": t.get("user_principal") or principal,
                "session_display_name": display_name,
                "prompt_text": t.get("prompt_text") or f"[Antigravity Request {req_id}]",
                "response_text": t.get("response_text") or "[Pending or empty model response]",
                "thought_text": telemetry_summary,
                "model_name": model_tag,
                "session_transcript_gcs_uri": archive_gcs_uri,
                "session_transcript_console_url": archive_console_url,
                "files": [],
                "event_timestamp": turn_ts,
                "harvested_at": now_iso,
            })

    return bq_rows


def harvest_single_event(log_entry: dict) -> dict:
    """
    Real-time event handler invoked by the Cloud Run Pub/Sub push endpoint.
    Inspects a single Cloud Logging entry and immediately harvests the affected
    Gemini Enterprise session or NotebookLM Enterprise notebook to GCS and BigQuery.
    """
    project_id = PROJECT_ID
    workforce_pool_id = WORKFORCE_POOL_ID
    bucket_name = get_bucket_name(project_id)

    log_name = log_entry.get("logName", "")
    jp = log_entry.get("jsonPayload", {})
    meta = jp.get("logMetadata", {})
    method = meta.get("methodName", "")
    raw_principal = jp.get("userIamPrincipal", "")
    user_principal = "" if raw_principal == "<elided>" else raw_principal

    if "gemini_enterprise_user_activity" in log_name:
        if method in AGENT_LIFECYCLE_USER_ACTIVITY_METHODS:
            rows, result = harvest_agent_lifecycle_event(log_entry, project_id, workforce_pool_id, bucket_name)
            if rows:
                load_rows_to_bigquery(rows, project_id)
            return result

        session_name = ""
        agent_name = ""
        seed_answer_id = ""
        seed_model_name = ""
        if method in ("StreamAssist", "Assist"):
            ans_name = jp.get("response", {}).get("answer", {}).get("name", "")
            if "/sessions/" in ans_name:
                session_name = ans_name.split("/assistAnswers/")[0]
                if "/assistAnswers/" in ans_name:
                    seed_answer_id = ans_name.split("/assistAnswers/")[1]
            agent_name = _extract_agent_name_from_stream_assist(jp, meta)
            m_name = jp.get("response", {}).get("modelInfo", {}).get("model", "")
            a_disp = jp.get("response", {}).get("agentInfo", {}).get("displayName", "")
            if a_disp and m_name:
                seed_model_name = f"{a_disp} ({m_name})"
            elif a_disp:
                seed_model_name = a_disp
            elif m_name:
                seed_model_name = m_name
            if agent_name and "agent:" not in seed_model_name.lower():
                aid = agent_name.rsplit("/agents/", 1)[-1]
                seed_model_name = f"{seed_model_name} [agent:custom-agent:{aid}]".strip()
        elif method in ("UploadSessionFile", "AddContextFile"):
            session_name = (
                jp.get("response", {}).get("session")
                or jp.get("request", {}).get("name")
                or meta.get("name", "")
            )
            if not jp.get("response", {}).get("fileId"):
                return {"status": "skipped", "reason": "UploadSessionFile initiation entry without fileId"}

        if "/sessions/" not in session_name:
            return {"status": "skipped", "reason": f"No session resource name found in {method}"}

        _, _, session_id = parse_session_resource(session_name)
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", session_id):
            raise ValueError("Invalid session_id format")

        sessions = discover_from_cloud_logging(project_id, hours=720, extra_filter=f'"{session_id}"')
        sinfo = sessions.get(session_name) or {
            "session_name": session_name,
            "user_iam_principal": user_principal,
            "agent_name": agent_name,
            "uploaded_file_ids": set(),
            "logged_file_names": {},
            "turn_models": {},
            "turn_timestamps": {},
            "latest_timestamp": log_entry.get("timestamp") or meta.get("timestamp"),
        }
        if user_principal and not sinfo.get("user_iam_principal"):
            sinfo["user_iam_principal"] = user_principal
        if agent_name and not sinfo.get("agent_name"):
            sinfo["agent_name"] = agent_name
        if seed_answer_id and seed_model_name and not sinfo.get("turn_models", {}).get(seed_answer_id):
            sinfo.setdefault("turn_models", {})[seed_answer_id] = seed_model_name

        rows = harvest_session(sinfo, project_id, workforce_pool_id, bucket_name)
        load_rows_to_bigquery(rows, project_id)
        return {
            "status": "harvested",
            "type": "gemini_enterprise_session",
            "session_id": session_id,
            "turns_loaded": len(rows),
        }

    elif "cloudaudit.googleapis.com" in log_name:
        rows, result = harvest_agent_lifecycle_event(log_entry, project_id, workforce_pool_id, bucket_name)
        if rows:
            load_rows_to_bigquery(rows, project_id)
        return result

    elif "notebooklm_enterprise_user_activity" in log_name:
        nb_supported_methods = {
            "GenerateFreeFormStreamed",
            "BatchCreateSources",
            "CreateNotebook",
            "CreateArtifact",
            "GetArtifact",
            "ListArtifacts",
            "CreateAudioOverview",
            "CreateNote",
            "MutateNote",
            "BatchGetNotes",
        }
        if method not in nb_supported_methods:
            return {"status": "skipped", "reason": f"Ignored NotebookLM method {method}"}

        nb_name = (
            meta.get("name")
            or jp.get("request", {}).get("name")
            or jp.get("request", {}).get("parent")
            or jp.get("response", {}).get("name")
            or ""
        )
        if "/notebooks/" not in nb_name:
            return {"status": "skipped", "reason": "No notebook resource name in log entry"}

        nb_name = (
            nb_name.split("/sources/")[0]
            .split("/audioOverviews/")[0]
            .split("/artifacts/")[0]
            .split("/notes/")[0]
        )
        _, nb_id = parse_notebook_resource(nb_name)

        rows = harvest_notebooklm_enterprise(
            project_id=project_id,
            workforce_pool_id=workforce_pool_id,
            bucket_name=bucket_name,
            hours=720,
            known_principals={user_principal} if user_principal else None,
            target_notebook_id=nb_id,
        )
        load_rows_to_bigquery(rows, project_id)
        return {
            "status": "harvested",
            "type": "notebooklm_notebook",
            "notebook_id": nb_id,
            "rows_loaded": len(rows),
        }

    elif "businessaicode.googleapis.com" in log_name:
        labels = log_entry.get("labels") if isinstance(log_entry.get("labels"), dict) else {}
        traj_id = str(labels.get("trajectory_id") or labels.get("request_id") or "").strip()
        rows = harvest_antigravity_devtools(
            project_id=project_id,
            bucket_name=bucket_name,
            hours=168,
            target_trajectory_id=traj_id if traj_id else None,
            seed_entries=[log_entry],
        )
        load_rows_to_bigquery(rows, project_id)
        return {
            "status": "harvested",
            "type": "antigravity_devtools_trajectory",
            "trajectory_id": traj_id or "all",
            "rows_loaded": len(rows),
        }

    return {"status": "skipped", "reason": f"Unhandled logName: {log_name}"}


def main() -> None:
    global PROJECT_ID, WORKFORCE_POOL_ID
    parser = argparse.ArgumentParser(description="Harvest Gemini Enterprise sessions, NotebookLM notebooks, Antigravity DevTools trajectories, and files to GCS & BigQuery.")
    parser.add_argument("--project-id", "--project", dest="project_id", default=PROJECT_ID, help="Google Cloud Project ID")
    parser.add_argument("--workforce-pool-id", default=WORKFORCE_POOL_ID, help="Workforce Identity Pool ID")
    parser.add_argument("--bucket-name", default="", help="Cloud Storage bucket name (default: <project_id>-ge-ediscovery)")
    parser.add_argument("--hours", type=int, default=168, help="Cloud Logging lookback window in hours (default: 168)")
    parser.add_argument(
        "--extra-session",
        action="append",
        default=[],
        help="Optional explicit session_name=user_iam_principal to harvest in addition to Cloud Logging discovery",
    )
    args = parser.parse_args()

    if not args.project_id or not args.workforce_pool_id:
        print("Error: --project-id (or GCP_PROJECT_ID) and --workforce-pool-id (or WORKFORCE_POOL_ID) are required.")
        sys.exit(1)

    PROJECT_ID = args.project_id
    WORKFORCE_POOL_ID = args.workforce_pool_id

    bucket_name = args.bucket_name or get_bucket_name(args.project_id)
    sessions = discover_from_cloud_logging(args.project_id, hours=args.hours)
    for item in args.extra_session:
        if "=" in item:
            sname, uprinc = item.split("=", 1)
            info = sessions.setdefault(sname, {
                "session_name": sname,
                "user_iam_principal": uprinc,
                "uploaded_file_ids": set(),
                "logged_file_names": {},
                "turn_models": {},
                "turn_timestamps": {},
                "latest_timestamp": None,
            })
            if uprinc:
                info["user_iam_principal"] = uprinc

    print(f"Discovered {len(sessions)} Gemini Enterprise session(s) to harvest.")
    all_rows: list[dict] = []
    known_principals: set[str] = set()

    try:
        agent_rows = harvest_agent_lifecycle_events(
            project_id=args.project_id,
            workforce_pool_id=args.workforce_pool_id,
            bucket_name=bucket_name,
            hours=max(args.hours, 720),
        )
        all_rows.extend(agent_rows)
        for ar in agent_rows:
            up = str(ar.get("user_iam_principal") or "").strip()
            if up and up != "unknown":
                known_principals.add(up)
    except Exception as e:
        print(f"  [!] Error harvesting Agent Lifecycle events: {e}")

    for sname, sinfo in sessions.items():
        if sinfo.get("user_iam_principal"):
            known_principals.add(sinfo["user_iam_principal"])
        try:
            rows = harvest_session(sinfo, args.project_id, args.workforce_pool_id, bucket_name)
            all_rows.extend(rows)
        except Exception as e:
            print(f"  [!] Error harvesting {sname}: {e}")

    try:
        nb_rows = harvest_notebooklm_enterprise(
            project_id=args.project_id,
            workforce_pool_id=args.workforce_pool_id,
            bucket_name=bucket_name,
            hours=max(args.hours, 720),
            known_principals=known_principals,
        )
        all_rows.extend(nb_rows)
    except Exception as e:
        print(f"  [!] Error harvesting NotebookLM Enterprise: {e}")

    try:
        agy_rows = harvest_antigravity_devtools(
            project_id=args.project_id,
            bucket_name=bucket_name,
            hours=max(args.hours, 720),
        )
        all_rows.extend(agy_rows)
    except Exception as e:
        print(f"  [!] Error harvesting Antigravity DevTools: {e}")

    load_rows_to_bigquery(all_rows, args.project_id)


if __name__ == "__main__":
    main()
