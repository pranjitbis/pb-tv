# pb-tv

Real-time AI video analytics and spatial operations hub powered by YOLOv8-Pose, MediaPipe, and OpenCV.

## Capabilities
- **Live Entry & Occupancy Tracking**: Tracks client entries, station occupancy, and real-time turnaround metrics.
- **Stylist & Service Telemetry**: Monitors active stylists, per-station service timers, and cumulative utilization.
- **Waiting Lounge Registry**: Tracks queue count and average wait duration with occlusion tolerance.
- **Zone Calibration Studio**: Interactive canvas to draw, rename, and configure service/waiting zones per video feed.

## Tech Stack
- **YOLOv8-Pose & MediaPipe**: Person detection, pose estimation, and posture classification
- **OpenCV**: Video stream ingestion, ROI mapping, and MJPEG rendering
- **Python (Flask)**: Backend server, video worker thread, and REST API
- **HTML / CSS / JS**: PB-TV Operations Dashboard UI

## Setup & Run
1. Create and activate virtual environment:
   ```powershell
   python -m venv venv
   .\venv\Scripts\Activate.ps1
   ```
2. Install dependencies:
   ```powershell
   pip install -r requirements.txt
   ```
3. Start the server:
   ```powershell
   python app.py
   ```
4. Open `http://localhost:5004` in your browser.
