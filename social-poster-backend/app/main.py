import os
import uuid
import shutil
from typing import Optional

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from starlette.responses import RedirectResponse

load_dotenv()

app = FastAPI()

# Disable CORS. Do not remove this for full-stack development.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Allows all origins
    allow_credentials=True,
    allow_methods=["*"],  # Allows all methods
    allow_headers=["*"],  # Allows all headers
)

FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173")
BACKEND_URL = os.getenv("BACKEND_URL", "http://localhost:8000")
MOBILE_SCHEME = os.getenv("MOBILE_SCHEME", "postit")

# Twitter/X OAuth 2.0 config
TWITTER_CLIENT_ID = os.getenv("TWITTER_CLIENT_ID", "")
TWITTER_CLIENT_SECRET = os.getenv("TWITTER_CLIENT_SECRET", "")

# Facebook config
FACEBOOK_APP_ID = os.getenv("FACEBOOK_APP_ID", "")
FACEBOOK_APP_SECRET = os.getenv("FACEBOOK_APP_SECRET", "")

# Google/YouTube config
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "")

# In-memory token storage (keyed by session_id)
user_sessions: dict[str, dict] = {}

UPLOAD_DIR = "/tmp/social-poster-uploads"
os.makedirs(UPLOAD_DIR, exist_ok=True)


@app.get("/healthz")
async def healthz():
    return {"status": "ok"}


# ---------- Session management ----------

@app.get("/api/session/status")
async def session_status(session_id: str):
    """Return which platforms are currently connected for a session."""
    session = user_sessions.get(session_id, {})
    return {
        "twitter": "twitter" in session,
        "facebook": "facebook" in session,
        "youtube": "youtube" in session,
        "instagram": "instagram" in session,
    }


# ---------- Twitter/X OAuth 2.0 with PKCE ----------

@app.get("/api/auth/twitter")
async def twitter_auth(session_id: str, redirect_to: str = ""):
    """Redirect user to Twitter OAuth 2.0 authorization."""
    redirect_uri = f"{BACKEND_URL}/api/auth/twitter/callback"
    state = f"{session_id}|twitter|{redirect_to}"
    code_challenge = "challenge"
    url = (
        "https://twitter.com/i/oauth2/authorize"
        f"?response_type=code"
        f"&client_id={TWITTER_CLIENT_ID}"
        f"&redirect_uri={redirect_uri}"
        f"&scope=tweet.read%20tweet.write%20users.read%20offline.access"
        f"&state={state}"
        f"&code_challenge={code_challenge}"
        f"&code_challenge_method=plain"
    )
    return RedirectResponse(url)


@app.get("/api/auth/twitter/callback")
async def twitter_callback(code: str, state: str):
    """Handle Twitter OAuth callback."""
    parts = state.split("|")
    session_id = parts[0]
    redirect_to = parts[2] if len(parts) > 2 else ""
    redirect_uri = f"{BACKEND_URL}/api/auth/twitter/callback"

    async with httpx.AsyncClient() as client:
        resp = await client.post(
            "https://api.twitter.com/2/oauth2/token",
            data={
                "code": code,
                "grant_type": "authorization_code",
                "client_id": TWITTER_CLIENT_ID,
                "redirect_uri": redirect_uri,
                "code_verifier": "challenge",
            },
            auth=(TWITTER_CLIENT_ID, TWITTER_CLIENT_SECRET),
        )

    base = redirect_to if redirect_to else FRONTEND_URL
    if resp.status_code == 200:
        tokens = resp.json()
        if session_id not in user_sessions:
            user_sessions[session_id] = {}
        user_sessions[session_id]["twitter"] = {
            "access_token": tokens["access_token"],
            "refresh_token": tokens.get("refresh_token"),
        }
        return RedirectResponse(f"{base}?auth=twitter&status=success")
    return RedirectResponse(f"{base}?auth=twitter&status=error")


# ---------- Facebook OAuth ----------

@app.get("/api/auth/facebook")
async def facebook_auth(session_id: str, redirect_to: str = ""):
    """Redirect user to Facebook OAuth."""
    redirect_uri = f"{BACKEND_URL}/api/auth/facebook/callback"
    state = f"{session_id}|facebook|{redirect_to}"
    url = (
        "https://www.facebook.com/v19.0/dialog/oauth"
        f"?client_id={FACEBOOK_APP_ID}"
        f"&redirect_uri={redirect_uri}"
        f"&state={state}"
        f"&scope=pages_manage_posts,pages_read_engagement,publish_video"
    )
    return RedirectResponse(url)


@app.get("/api/auth/facebook/callback")
async def facebook_callback(code: str, state: str):
    """Handle Facebook OAuth callback."""
    parts = state.split("|")
    session_id = parts[0]
    redirect_to = parts[2] if len(parts) > 2 else ""
    redirect_uri = f"{BACKEND_URL}/api/auth/facebook/callback"

    async with httpx.AsyncClient() as client:
        resp = await client.get(
            "https://graph.facebook.com/v19.0/oauth/access_token",
            params={
                "client_id": FACEBOOK_APP_ID,
                "client_secret": FACEBOOK_APP_SECRET,
                "redirect_uri": redirect_uri,
                "code": code,
            },
        )

    if resp.status_code == 200:
        tokens = resp.json()
        if session_id not in user_sessions:
            user_sessions[session_id] = {}
        user_sessions[session_id]["facebook"] = {
            "access_token": tokens["access_token"],
        }
        # Also try to get page tokens for posting
        async with httpx.AsyncClient() as client:
            pages_resp = await client.get(
                "https://graph.facebook.com/v19.0/me/accounts",
                params={"access_token": tokens["access_token"]},
            )
            if pages_resp.status_code == 200:
                pages_data = pages_resp.json().get("data", [])
                if pages_data:
                    user_sessions[session_id]["facebook"]["page_id"] = pages_data[0]["id"]
                    user_sessions[session_id]["facebook"]["page_token"] = pages_data[0]["access_token"]

        base = redirect_to if redirect_to else FRONTEND_URL
        return RedirectResponse(f"{base}?auth=facebook&status=success")
    base = redirect_to if redirect_to else FRONTEND_URL
    return RedirectResponse(f"{base}?auth=facebook&status=error")


# ---------- Instagram OAuth (via Facebook) ----------

@app.get("/api/auth/instagram")
async def instagram_auth(session_id: str, redirect_to: str = ""):
    """Redirect user to Instagram OAuth (via Facebook)."""
    redirect_uri = f"{BACKEND_URL}/api/auth/instagram/callback"
    state = f"{session_id}|instagram|{redirect_to}"
    url = (
        "https://www.facebook.com/v19.0/dialog/oauth"
        f"?client_id={FACEBOOK_APP_ID}"
        f"&redirect_uri={redirect_uri}"
        f"&state={state}"
        f"&scope=instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement"
    )
    return RedirectResponse(url)


@app.get("/api/auth/instagram/callback")
async def instagram_callback(code: str, state: str):
    """Handle Instagram OAuth callback."""
    parts = state.split("|")
    session_id = parts[0]
    redirect_to = parts[2] if len(parts) > 2 else ""
    redirect_uri = f"{BACKEND_URL}/api/auth/instagram/callback"

    async with httpx.AsyncClient() as client:
        resp = await client.get(
            "https://graph.facebook.com/v19.0/oauth/access_token",
            params={
                "client_id": FACEBOOK_APP_ID,
                "client_secret": FACEBOOK_APP_SECRET,
                "redirect_uri": redirect_uri,
                "code": code,
            },
        )

    if resp.status_code == 200:
        tokens = resp.json()
        if session_id not in user_sessions:
            user_sessions[session_id] = {}

        # Get Instagram Business Account ID through Facebook Pages
        async with httpx.AsyncClient() as client:
            pages_resp = await client.get(
                "https://graph.facebook.com/v19.0/me/accounts",
                params={"access_token": tokens["access_token"]},
            )
            ig_account_id = None
            page_token = None
            if pages_resp.status_code == 200:
                pages = pages_resp.json().get("data", [])
                for page in pages:
                    page_token = page["access_token"]
                    ig_resp = await client.get(
                        f"https://graph.facebook.com/v19.0/{page['id']}",
                        params={
                            "fields": "instagram_business_account",
                            "access_token": page_token,
                        },
                    )
                    if ig_resp.status_code == 200:
                        ig_data = ig_resp.json().get("instagram_business_account")
                        if ig_data:
                            ig_account_id = ig_data["id"]
                            break

            user_sessions[session_id]["instagram"] = {
                "access_token": tokens["access_token"],
                "page_token": page_token,
                "ig_account_id": ig_account_id,
            }

        base = redirect_to if redirect_to else FRONTEND_URL
        return RedirectResponse(f"{base}?auth=instagram&status=success")
    base = redirect_to if redirect_to else FRONTEND_URL
    return RedirectResponse(f"{base}?auth=instagram&status=error")


# ---------- YouTube/Google OAuth ----------

@app.get("/api/auth/youtube")
async def youtube_auth(session_id: str, redirect_to: str = ""):
    """Redirect user to Google/YouTube OAuth."""
    redirect_uri = f"{BACKEND_URL}/api/auth/youtube/callback"
    state = f"{session_id}|youtube|{redirect_to}"
    url = (
        "https://accounts.google.com/o/oauth2/v2/auth"
        f"?client_id={GOOGLE_CLIENT_ID}"
        f"&redirect_uri={redirect_uri}"
        f"&response_type=code"
        f"&scope=https://www.googleapis.com/auth/youtube.upload%20https://www.googleapis.com/auth/youtube"
        f"&state={state}"
        f"&access_type=offline"
        f"&prompt=consent"
    )
    return RedirectResponse(url)


@app.get("/api/auth/youtube/callback")
async def youtube_callback(code: str, state: str):
    """Handle YouTube/Google OAuth callback."""
    parts = state.split("|")
    session_id = parts[0]
    redirect_to = parts[2] if len(parts) > 2 else ""
    redirect_uri = f"{BACKEND_URL}/api/auth/youtube/callback"

    async with httpx.AsyncClient() as client:
        resp = await client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": GOOGLE_CLIENT_ID,
                "client_secret": GOOGLE_CLIENT_SECRET,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )

    base = redirect_to if redirect_to else FRONTEND_URL
    if resp.status_code == 200:
        tokens = resp.json()
        if session_id not in user_sessions:
            user_sessions[session_id] = {}
        user_sessions[session_id]["youtube"] = {
            "access_token": tokens["access_token"],
            "refresh_token": tokens.get("refresh_token"),
        }
        return RedirectResponse(f"{base}?auth=youtube&status=success")
    return RedirectResponse(f"{base}?auth=youtube&status=error")


# ---------- Disconnect ----------

@app.post("/api/auth/disconnect")
async def disconnect(session_id: str, platform: str):
    """Disconnect a platform from the session."""
    session = user_sessions.get(session_id, {})
    if platform in session:
        del session[platform]
    return {"status": "disconnected", "platform": platform}


# ---------- Posting endpoints ----------

@app.post("/api/post")
async def create_post(
    session_id: str = Form(...),
    text: str = Form(""),
    platforms: str = Form(...),
    media: Optional[UploadFile] = File(None),
):
    """Post content to selected social media platforms."""
    session = user_sessions.get(session_id, {})
    platform_list = [p.strip() for p in platforms.split(",") if p.strip()]

    # Save uploaded media if present
    media_path = None
    media_type = None
    if media and media.filename:
        ext = os.path.splitext(media.filename)[1]
        media_path = os.path.join(UPLOAD_DIR, f"{uuid.uuid4()}{ext}")
        with open(media_path, "wb") as f:
            shutil.copyfileobj(media.file, f)
        content_type = media.content_type or ""
        if content_type.startswith("image"):
            media_type = "image"
        elif content_type.startswith("video"):
            media_type = "video"

    results: dict[str, dict] = {}

    for platform in platform_list:
        if platform not in session:
            results[platform] = {"success": False, "error": "Not connected"}
            continue

        try:
            if platform == "twitter":
                result = await post_to_twitter(session["twitter"], text, media_path, media_type)
            elif platform == "facebook":
                result = await post_to_facebook(session["facebook"], text, media_path, media_type)
            elif platform == "instagram":
                result = await post_to_instagram(session["instagram"], text, media_path, media_type)
            elif platform == "youtube":
                result = await post_to_youtube(session["youtube"], text, media_path, media_type)
            else:
                result = {"success": False, "error": f"Unknown platform: {platform}"}
            results[platform] = result
        except Exception as e:
            results[platform] = {"success": False, "error": str(e)}

    # Clean up uploaded file
    if media_path and os.path.exists(media_path):
        os.remove(media_path)

    return {"results": results}


# ---------- Platform-specific posting functions ----------

async def post_to_twitter(
    creds: dict, text: str, media_path: Optional[str], media_type: Optional[str]
) -> dict:
    """Post to Twitter/X using v2 API."""
    access_token = creds["access_token"]
    headers = {"Authorization": f"Bearer {access_token}"}

    async with httpx.AsyncClient() as client:
        media_id = None
        if media_path and media_type:
            with open(media_path, "rb") as f:
                files = {"media": f}
                upload_resp = await client.post(
                    "https://upload.twitter.com/1.1/media/upload.json",
                    headers=headers,
                    files=files,
                )
                if upload_resp.status_code == 200:
                    media_id = upload_resp.json().get("media_id_string")

        payload: dict = {}
        if text:
            payload["text"] = text
        if media_id:
            payload["media"] = {"media_ids": [media_id]}

        resp = await client.post(
            "https://api.twitter.com/2/tweets",
            headers={**headers, "Content-Type": "application/json"},
            json=payload,
        )

        if resp.status_code in (200, 201):
            return {"success": True, "data": resp.json()}
        return {"success": False, "error": resp.text}


async def post_to_facebook(
    creds: dict, text: str, media_path: Optional[str], media_type: Optional[str]
) -> dict:
    """Post to Facebook Page using Graph API."""
    page_token = creds.get("page_token", creds["access_token"])
    page_id = creds.get("page_id", "me")

    async with httpx.AsyncClient() as client:
        if media_path and media_type == "image":
            with open(media_path, "rb") as f:
                resp = await client.post(
                    f"https://graph.facebook.com/v19.0/{page_id}/photos",
                    data={"message": text, "access_token": page_token},
                    files={"source": f},
                )
        elif media_path and media_type == "video":
            with open(media_path, "rb") as f:
                resp = await client.post(
                    f"https://graph.facebook.com/v19.0/{page_id}/videos",
                    data={"description": text, "access_token": page_token},
                    files={"source": f},
                )
        else:
            resp = await client.post(
                f"https://graph.facebook.com/v19.0/{page_id}/feed",
                data={"message": text, "access_token": page_token},
            )

        if resp.status_code == 200:
            return {"success": True, "data": resp.json()}
        return {"success": False, "error": resp.text}


async def post_to_instagram(
    creds: dict, text: str, media_path: Optional[str], media_type: Optional[str]
) -> dict:
    """Post to Instagram using Graph API (requires Business account)."""
    ig_account_id = creds.get("ig_account_id")
    page_token = creds.get("page_token", creds["access_token"])

    if not ig_account_id:
        return {"success": False, "error": "No Instagram Business account found"}

    if not media_path:
        return {"success": False, "error": "Instagram requires an image or video"}

    async with httpx.AsyncClient() as client:
        if media_type == "image":
            create_resp = await client.post(
                f"https://graph.facebook.com/v19.0/{ig_account_id}/media",
                data={
                    "caption": text,
                    "image_url": "https://placeholder.com/image.jpg",
                    "access_token": page_token,
                },
            )
        elif media_type == "video":
            create_resp = await client.post(
                f"https://graph.facebook.com/v19.0/{ig_account_id}/media",
                data={
                    "caption": text,
                    "video_url": "https://placeholder.com/video.mp4",
                    "media_type": "VIDEO",
                    "access_token": page_token,
                },
            )
        else:
            return {"success": False, "error": "Unsupported media type for Instagram"}

        if create_resp.status_code == 200:
            creation_id = create_resp.json().get("id")
            publish_resp = await client.post(
                f"https://graph.facebook.com/v19.0/{ig_account_id}/media_publish",
                data={
                    "creation_id": creation_id,
                    "access_token": page_token,
                },
            )
            if publish_resp.status_code == 200:
                return {"success": True, "data": publish_resp.json()}
            return {"success": False, "error": publish_resp.text}
        return {"success": False, "error": create_resp.text}


async def post_to_youtube(
    creds: dict, text: str, media_path: Optional[str], media_type: Optional[str]
) -> dict:
    """Upload video to YouTube using Data API v3."""
    access_token = creds["access_token"]

    if not media_path or media_type != "video":
        return {"success": False, "error": "YouTube requires a video file"}

    headers = {"Authorization": f"Bearer {access_token}"}

    async with httpx.AsyncClient(timeout=300) as client:
        metadata = {
            "snippet": {
                "title": text[:100] if text else "Uploaded via Post It",
                "description": text or "Uploaded via Post It",
                "categoryId": "22",
            },
            "status": {
                "privacyStatus": "public",
            },
        }

        init_resp = await client.post(
            "https://www.googleapis.com/upload/youtube/v3/videos"
            "?uploadType=resumable&part=snippet,status",
            headers={**headers, "Content-Type": "application/json"},
            json=metadata,
        )

        if init_resp.status_code != 200:
            return {"success": False, "error": init_resp.text}

        upload_url = init_resp.headers.get("location")
        if not upload_url:
            return {"success": False, "error": "No upload URL returned"}

        with open(media_path, "rb") as f:
            video_data = f.read()

        upload_resp = await client.put(
            upload_url,
            headers={"Content-Type": "video/*"},
            content=video_data,
        )

        if upload_resp.status_code in (200, 201):
            return {"success": True, "data": upload_resp.json()}
        return {"success": False, "error": upload_resp.text}
