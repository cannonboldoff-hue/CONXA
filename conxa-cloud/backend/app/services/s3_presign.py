"""AWS Signature V4 presigned URLs, for an Enterprise customer's own S3-compatible storage.

Path-style (``<endpoint>/<bucket>/<key>``), which AWS S3, Cloudflare R2 and MinIO all accept.
Standard library only.
"""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import socket
from datetime import UTC, datetime
from urllib.parse import quote, urlsplit

_ALGORITHM = "AWS4-HMAC-SHA256"


def _sign(key: bytes, message: str) -> bytes:
    return hmac.new(key, message.encode("utf-8"), hashlib.sha256).digest()


def presign(
    method: str, *, endpoint: str, bucket: str, key: str, access_key: str, secret_key: str,
    region: str = "us-east-1", expires: int = 900, now: datetime | None = None,
) -> str:
    now = now or datetime.now(UTC)
    stamp, day = now.strftime("%Y%m%dT%H%M%SZ"), now.strftime("%Y%m%d")
    parts = urlsplit(endpoint.rstrip("/"))
    path = "/".join(p for p in (parts.path.strip("/"), bucket, key) if p)
    canonical_uri = "/" + quote(path, safe="/-_.~")
    scope = f"{day}/{region}/s3/aws4_request"
    query = {
        "X-Amz-Algorithm": _ALGORITHM,
        "X-Amz-Credential": f"{access_key}/{scope}",
        "X-Amz-Date": stamp,
        "X-Amz-Expires": str(int(expires)),
        "X-Amz-SignedHeaders": "host",
    }
    canonical_query = "&".join(f"{quote(k, safe='-_.~')}={quote(v, safe='-_.~')}" for k, v in sorted(query.items()))
    request = "\n".join([method.upper(), canonical_uri, canonical_query, f"host:{parts.netloc}\n", "host",
                         "UNSIGNED-PAYLOAD"])
    to_sign = "\n".join([_ALGORITHM, stamp, scope, hashlib.sha256(request.encode()).hexdigest()])
    signing = _sign(_sign(_sign(_sign(("AWS4" + secret_key).encode(), day), region), "s3"), "aws4_request")
    signature = hmac.new(signing, to_sign.encode(), hashlib.sha256).hexdigest()
    return f"{parts.scheme}://{parts.netloc}{canonical_uri}?{canonical_query}&X-Amz-Signature={signature}"


def public_https_endpoint(endpoint: str) -> bool:
    """The cloud itself calls this address to test it, so it must not point inside our network."""
    parts = urlsplit(str(endpoint or ""))
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password:
        return False
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(parts.hostname, parts.port or 443)}
    except OSError:
        return False
    return all(ipaddress.ip_address(a).is_global for a in addresses)
