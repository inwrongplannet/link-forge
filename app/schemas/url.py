import uuid
from typing import Annotated
from datetime import datetime

from pydantic import BaseModel, Field, HttpUrl, field_validator

from app.core.reserved import RESERVED_PATHS


class UrlCreateRequest(BaseModel):
    original_url: HttpUrl
    custom_alias: str | None = Field(default=None, max_length=16)  # length of urls.short_code
    expires_at: datetime | None = None

    @field_validator("custom_alias")
    @classmethod
    def alias_is_url_safe(cls, v):
        if v and not v.isalnum():
            raise ValueError("custom_alias must be alphanumeric")
        if v and v.lower() in RESERVED_PATHS:
            raise ValueError("That alias is reserved. Pick another")
        return v

class UrlResponse(BaseModel):
    id: str
    short_code: str
    short_url: str
    original_url: str
    is_active: bool
    click_count: int
    expires_at: datetime | None
    created_at: datetime

    class Config:
        from_attributes = True

class UrlSummary(BaseModel):
    total_links: int
    active_links: int
    total_clicks: int

class UrlUpdateRequest(BaseModel):
    original_url: HttpUrl | None = None
    is_active: bool | None = None
    expires_at: datetime | None = None
