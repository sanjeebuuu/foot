# Deploying Football 3D to Railway

This project runs as a **single Node.js service** on Railway: Express serves the built Vite client from `client/dist` and hosts the WebSocket server at `/ws` on the same port.

## Prerequisites
- A GitHub repository containing this project
- A [Railway](https://railway.app) account
- Node.js >= 20 (`engines.node` is set in `package.json`)

## Exact Railway Setup Steps
1. **Push to GitHub**: Commit and push this repository to GitHub.
2. **Create Railway Project**:
   - Open Railway Dashboard -> **New Project** -> **Deploy from GitHub repo**.
   - Select your repository.
3. **Configure Service Settings** (Settings -> Build & Deploy):
   - **Install Command**: `npm install` (default)
   - **Build Command**: `npm run build`
   - **Start Command**: `npm start`
   - **Healthcheck Path**: `/health`
4. **Networking**:
   - Railway automatically sets `PORT` and enables HTTPS/WSS termination.
   - Under **Settings -> Networking**, click **Generate Domain** to expose your public URL.
5. **Verify**:
   - Open `https://<your-domain>/health` -> should return `200` with `{"status":"ok",...}`.
   - Open `https://<your-domain>/` -> loads the 3D Football client and connects via `wss://<your-domain>/ws`.
