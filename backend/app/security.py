"""Owner auth for the local REST API: bcrypt password + JWT bearer tokens.

This is the LOCAL API guard. The public Vercel dashboard will additionally use
Supabase Auth; this keeps the Pi's own API protected on the LAN.
"""
import datetime as dt

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer

from .config import settings

oauth2 = OAuth2PasswordBearer(tokenUrl="api/auth/login", auto_error=False)


def hash_password(p: str) -> str:
    return bcrypt.hashpw(p.encode()[:72], bcrypt.gensalt()).decode()


def verify_password(p: str, hashed: str) -> bool:
    if not hashed:
        return False
    try:
        return bcrypt.checkpw(p.encode()[:72], hashed.encode())
    except Exception:
        return False


def create_token(sub: str) -> str:
    now = dt.datetime.now(dt.timezone.utc)
    payload = {
        "sub": sub,
        "iat": now,
        "exp": now + dt.timedelta(minutes=settings.jwt_ttl_min),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def require_owner(token: str = Depends(oauth2)) -> str:
    cred_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Not authenticated",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if not token:
        raise cred_exc
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise cred_exc
    sub = payload.get("sub")
    if not sub:
        raise cred_exc
    return sub
