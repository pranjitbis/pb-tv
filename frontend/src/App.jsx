import { useEffect, useRef, useState } from 'react';
import {
  LuTv,
  LuRadio,
  LuEye,
  LuEyeOff,
  LuVideo,
  LuUpload,
  LuUsers,
  LuActivity,
  LuGauge,
  LuArmchair,
  LuClock,
  LuCircleCheck,
  LuCircleAlert,
  LuUser
} from 'react-icons/lu';

export default function App() {
  const [data, setData] = useState({
    total_entries: 0,
    load_factor: '0%',
    turnaround_rate: '0.0/hr',
    stations: {},
    waiting: { count: 0, avg_wait_time: 0, queue: [] },
    current_video: '',
    available_videos: []
  });
  const [showSkeletons, setShowSkeletons] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [streamKey, setStreamKey] = useState(() => Date.now());
  const [toasts, setToasts] = useState([]);
  const fileInputRef = useRef(null);

  const pushToast = (message, isError = false) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, isError }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  };

  useEffect(() => {
    let active = true;
    const poll = () => {
      fetch('/api/data')
        .then((res) => res.json())
        .then((payload) => {
          if (active) setData(payload);
        })
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const handleToggleSkeletons = async () => {
    try {
      const res = await fetch('/api/toggle_skeletons', { method: 'POST' });
      const payload = await res.json();
      const next = Boolean(payload.show_skeletons);
      setShowSkeletons(next);
      pushToast(`Pose overlay ${next ? 'enabled' : 'disabled'}`);
    } catch {
      pushToast('Failed to toggle pose overlay', true);
    }
  };

  const handleSelectVideo = async (e) => {
    const video = e.target.value;
    try {
      await fetch('/api/select_video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video })
      });
      setStreamKey(Date.now());
      pushToast(`Switched feed to ${video}`);
    } catch {
      pushToast('Failed to switch video feed', true);
    }
  };

  const handleUploadVideo = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await fetch('/api/upload_video', {
        method: 'POST',
        body: formData
      });
      const payload = await res.json();
      if (payload.error) {
        pushToast(payload.error, true);
      } else {
        setStreamKey(Date.now());
        pushToast(`Uploaded ${payload.filename || file.name}`);
      }
    } catch {
      pushToast('Video upload failed', true);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const stationsList = Object.entries(data.stations || {});
  const waiting = data.waiting || { count: 0, avg_wait_time: 0, queue: [] };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-section">
          <div className="brand-mark" aria-hidden="true">
            <LuTv size={20} strokeWidth={1.75} />
          </div>
          <div className="brand-text">
            <h1>PB-TV</h1>
            <span className="brand-subtitle">Spatial Intelligence Hub</span>
          </div>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className={`btn-ghost ${showSkeletons ? 'active' : ''}`}
            onClick={handleToggleSkeletons}
            title="Toggle Pose Keypoints"
          >
            {showSkeletons ? <LuEye size={16} strokeWidth={1.75} /> : <LuEyeOff size={16} strokeWidth={1.75} />}
            <span>Pose Overlay</span>
          </button>
          <div className="live-pill" role="status" aria-live="polite">
            <LuRadio size={14} strokeWidth={2} />
            <span>YOLOv8-Pose &bull; 30 FPS</span>
          </div>
        </div>
      </header>

      <main className="dashboard-container">
        {/* Left Column: Live Camera Feed */}
        <section className="monitor-panel" aria-label="Live Video Monitoring">
          <div className="card">
            <div className="card-header">
              <div className="card-heading">
                <h2 className="card-title">Live Camera Feed</h2>
                <span className="card-subtitle">CLIENT DETECTION &amp; ZONE TELEMETRY // 30 FPS</span>
              </div>
            </div>

            <div className="video-controls-bar">
              <div className="control-group">
                <label htmlFor="video-select" className="control-label">
                  <LuVideo size={14} strokeWidth={1.75} />
                  <span>Source</span>
                </label>
                <select
                  id="video-select"
                  className="select-video-dropdown"
                  value={data.current_video || ''}
                  onChange={handleSelectVideo}
                >
                  {(data.available_videos || []).map((vid) => (
                    <option key={vid} value={vid}>
                      {vid}
                    </option>
                  ))}
                </select>
              </div>

              <div className="control-group">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4"
                  className="visually-hidden"
                  onChange={handleUploadVideo}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <LuUpload size={15} strokeWidth={1.75} />
                  <span>{uploading ? 'Uploading...' : 'Upload Footage'}</span>
                </button>
              </div>
            </div>

            <div className="camera-feed-box">
              <img
                src={`/video_feed?t=${streamKey}`}
                alt="PB-TV Live AI Video Processing Stream"
                id="video-stream"
              />
            </div>
          </div>
        </section>

        {/* Right Column: Client & Station Telemetry */}
        <section className="analytics-panel" aria-label="Operational Telemetry">
          <div className="kpi-row">
            <div className="kpi-box entries">
              <div className="kpi-head">
                <span className="kpi-title">Total Clients</span>
                <LuUsers size={16} className="kpi-icon entries" />
              </div>
              <span className="kpi-val" id="entries-count">
                {data.total_entries ?? 0}
              </span>
            </div>

            <div className="kpi-box load">
              <div className="kpi-head">
                <span className="kpi-title">Floor Load</span>
                <LuActivity size={16} className="kpi-icon load" />
              </div>
              <span className="kpi-val" id="load-factor">
                {data.load_factor || '0%'}
              </span>
            </div>

            <div className="kpi-box turnaround">
              <div className="kpi-head">
                <span className="kpi-title">Turnaround Rate</span>
                <LuGauge size={16} className="kpi-icon turnaround" />
              </div>
              <span className="kpi-val" id="turnaround-rate">
                {data.turnaround_rate || '0.0/hr'}
              </span>
            </div>
          </div>

          {/* Active Stations */}
          <div className="card">
            <div className="card-header">
              <div className="card-title-row">
                <LuArmchair size={17} className="card-title-icon" />
                <h2 className="card-title">Active Stations</h2>
              </div>
              <span className="card-subtitle">Client Occupancy</span>
            </div>

            <div className="stations-list" id="stations-container">
              {stationsList.length === 0 ? (
                <div className="empty-state">No stations configured for this feed.</div>
              ) : (
                stationsList.map(([zid, station]) => {
                  const isOccupied = station.status === 'Occupied';
                  return (
                    <div className="station-row" key={zid}>
                      <div className="station-info">
                        <span
                          className={`station-dot ${isOccupied ? 'status-occupied' : 'status-vacant'}`}
                          aria-label={station.status}
                        />
                        <div className="station-text">
                          <div className="station-title">{station.name}</div>
                          <div className="station-desc">
                            {isOccupied ? 'Client in Service' : 'Ready for Client'}
                          </div>
                        </div>
                      </div>

                      <div className="station-stats">
                        <div className="stat-col">
                          <span className="stat-lbl">Active</span>
                          <span className={`stat-val ${isOccupied ? 'active-time' : ''}`}>
                            {isOccupied ? `${station.current_duration}s` : '--'}
                          </span>
                        </div>
                        <div className="stat-col">
                          <span className="stat-lbl">Total</span>
                          <span className="stat-val">{station.total_occupancy_time || 0}s</span>
                        </div>
                        <div className="stat-col">
                          <span className="stat-lbl">Avg</span>
                          <span className="stat-val">{station.average_duration || 0}s</span>
                        </div>
                        <div className="stat-col">
                          <span className="stat-lbl">Clients</span>
                          <span className="stat-val">{station.total_services || 0}</span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Waiting Lounge */}
          <div className="card">
            <div className="card-header">
              <div className="card-title-row">
                <LuClock size={17} className="card-title-icon" />
                <h2 className="card-title">Waiting Lounge</h2>
              </div>
              <span className="card-subtitle">Live Queue &amp; Wait Time</span>
            </div>

            <div className="waiting-summary-grid">
              <div className="summary-tile">
                <span className="summary-label">Currently Waiting</span>
                <div className="summary-value" id="waiting-count">
                  {waiting.count ?? 0}
                </div>
              </div>
              <div className="summary-tile">
                <span className="summary-label">Avg Wait Time</span>
                <div className="summary-value" id="waiting-avg">
                  {waiting.avg_wait_time ?? 0}s
                </div>
              </div>
            </div>

            <div className="queue-list" id="waiting-container">
              {!waiting.queue || waiting.queue.length === 0 ? (
                <div className="empty-state">
                  <LuCircleCheck size={15} />
                  <span>No clients currently waiting</span>
                </div>
              ) : (
                waiting.queue.map((item) => (
                  <div className="queue-card" key={item.client_id}>
                    <div className="queue-meta">
                      <div className="queue-avatar">
                        <LuUser size={16} strokeWidth={1.75} />
                      </div>
                      <div>
                        <h4>Client #{item.client_id}</h4>
                        <span className="queue-sub">Waiting in lounge</span>
                      </div>
                    </div>
                    <div className="queue-right">
                      <span className="queue-badge">Waiting</span>
                      <span className="queue-clock">{item.duration}s</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </main>

      <div className="toast-container" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.isError ? 'error' : ''}`}>
            {t.isError ? <LuCircleAlert size={16} /> : <LuCircleCheck size={16} />}
            <span>{t.message}</span>
          </div>
        ))}
      </div>

      <footer className="site-footer">
        PB-TV &copy; 2026 &mdash; Real-Time Computer Vision &amp; Spatial Analytics
      </footer>
    </div>
  );
}
