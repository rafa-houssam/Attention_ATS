"""Serve only compiled assets and read-only analytical endpoints on loopback."""
from pathlib import Path
from fastapi import FastAPI, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
import uvicorn
import api

ROOT = Path(__file__).resolve().parent
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])
app.add_middleware(GZipMiddleware, minimum_size=2048, compresslevel=3)


@app.get("/api/forecast")
def projections():
    path = ROOT / "data/forecast.json"
    if not path.is_file():
        raise HTTPException(503, "Run forecast.py to generate the projection.")
    return FileResponse(path, media_type="application/json")


app.mount("/api", api.app)
if (ROOT / "dist/index.html").is_file():
    app.mount("/", StaticFiles(directory=ROOT / "dist", html=True))
else:
    @app.get("/")
    def missing():
        raise HTTPException(503, "Build the web app with npm run build.")


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8765)

