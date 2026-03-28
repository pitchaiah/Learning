# Post It - Social Media Poster

Post to all your social media accounts from a single interface.

## Features

- Connect **Twitter/X, Facebook, Instagram, YouTube** via OAuth
- Compose text posts with image/video upload
- Post to multiple platforms simultaneously
- Dark theme UI
- React Native (Expo) for Android support

## Project Structure

- `post-it/` - React Native (Expo) mobile & web app
- `social-poster-backend/` - FastAPI backend for OAuth and posting

## Setup

See each subfolder's README or documentation for setup instructions.

### Backend
```bash
cd social-poster-backend
cp .env.example .env  # Fill in your API keys
poetry install
poetry run fastapi dev app/main.py
```

### Mobile App
```bash
cd post-it
npm install
npx expo start
```

### Build Android APK
```bash
cd post-it
npm install -g eas-cli
eas login
eas build --platform android --profile preview
```
