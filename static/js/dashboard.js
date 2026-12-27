// PB-TV Spatial Intelligence Hub - Frontend Controller

let currentVideoName = "";

function showToast(message, isError = false) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
        el.remove();
    }, 3500);
}

// ----------------------------------------------------------------------
// Dashboard Polling & UI Rendering
// ----------------------------------------------------------------------

function updateDashboard() {
    fetch('/api/data')
        .then(res => res.json())
        .then(data => {
            document.getElementById('entries-count').innerText = data.total_entries ?? 0;
            document.getElementById('load-factor').innerText = data.load_factor || "0%";
            document.getElementById('turnaround-rate').innerText = data.turnaround_rate || "0.0/hr";

            syncVideoDropdown(data.available_videos, data.current_video);
            renderStations(data.stations || data.chairs || {});
            renderWaitingLounge(data.waiting || { count: 0, avg_wait_time: 0, queue: [] });
        })
        .catch(err => console.error("Error fetching dashboard data:", err));
}

function syncVideoDropdown(availableVideos, activeVideo) {
    if (!availableVideos || !activeVideo) return;
    const selectEl = document.getElementById('video-select');

    if (currentVideoName !== activeVideo || selectEl.options.length !== availableVideos.length) {
        currentVideoName = activeVideo;
        selectEl.innerHTML = '';
        availableVideos.forEach(vid => {
            const opt = document.createElement('option');
            opt.value = vid;
            opt.innerText = vid;
            if (vid === activeVideo) opt.selected = true;
            selectEl.appendChild(opt);
        });
    }
}

function renderStations(stations) {
    const container = document.getElementById('stations-container');
    container.innerHTML = '';

    const keys = Object.keys(stations);
    if (keys.length === 0) {
        container.innerHTML = '<div class="empty-state">No stations configured for this feed.</div>';
        return;
    }

    keys.forEach(zid => {
        const station = stations[zid];
        const isOccupied = station.status === 'Occupied';
        const dotClass = isOccupied ? 'status-occupied' : 'status-vacant';
        const durationStr = isOccupied ? `${station.current_duration}s` : '--';
        const remarksStr = station.remarks ? station.remarks : (isOccupied ? 'In Active Service' : 'Ready for Client');

        const row = `
            <div class="station-row">
                <div class="station-info">
                    <div class="station-dot ${dotClass}"></div>
                    <div class="station-text">
                        <div class="station-title">${station.name}</div>
                        <div class="station-desc" title="${remarksStr}">${remarksStr}</div>
                    </div>
                </div>
                <div class="station-stats">
                    <div class="stat-col">
                        <span class="stat-lbl">Active</span>
                        <span class="stat-val ${isOccupied ? 'active-time' : ''}">${durationStr}</span>
                    </div>
                    <div class="stat-col">
                        <span class="stat-lbl">Total</span>
                        <span class="stat-val">${station.total_occupancy_time || 0}s</span>
                    </div>
                    <div class="stat-col">
                        <span class="stat-lbl">Avg</span>
                        <span class="stat-val">${station.average_duration || 0}s</span>
                    </div>
                    <div class="stat-col">
                        <span class="stat-lbl">Clients</span>
                        <span class="stat-val">${station.total_services || 0}</span>
                    </div>
                </div>
            </div>
        `;
        container.insertAdjacentHTML('beforeend', row);
    });
}

function renderWaitingLounge(waitingData) {
    document.getElementById('waiting-count').innerText = waitingData.count ?? 0;
    document.getElementById('waiting-avg').innerText = `${waitingData.avg_wait_time ?? 0}s`;

    const container = document.getElementById('waiting-container');
    container.innerHTML = '';

    if (!waitingData.queue || waitingData.queue.length === 0) {
        container.innerHTML = '<div class="empty-state">No clients currently waiting</div>';
        return;
    }

    waitingData.queue.forEach(item => {
        const card = `
            <div class="barber-card">
                <div class="barber-meta">
                    <div class="barber-pic">C</div>
                    <div class="barber-info">
                        <h4>Client #${item.client_id}</h4>
                        <div class="barber-sub">Waiting in lounge</div>
                    </div>
                </div>
                <div class="barber-right">
                    <span class="barber-badge waiting">Waiting</span>
                    <span class="barber-clock">${item.duration}s</span>
                </div>
            </div>
        `;
        container.insertAdjacentHTML('beforeend', card);
    });
}

function renderStylists(barbers) {
    const container = document.getElementById('barbers-container');
    container.innerHTML = '';

    const keys = Object.keys(barbers);
    if (keys.length === 0) {
        container.innerHTML = '<div class="empty-state">No active stylists detected</div>';
        return;
    }

    keys.forEach(bid => {
        const barber = barbers[bid];
        const initial = (barber.name || 'S').charAt(0);
        const isServicing = barber.status === 'Servicing';
        const statusClass = isServicing ? 'servicing' : 'idle';
        const statusText = isServicing ? 'Servicing Client' : 'Idle / Between Clients';
        const avatarHtml = barber.avatar
            ? `<img src="${barber.avatar}" class="barber-avatar" alt="${barber.name}">`
            : `<div class="barber-pic">${initial}</div>`;

        const card = `
            <div class="barber-card">
                <div class="barber-meta">
                    ${avatarHtml}
                    <div class="barber-info">
                        <h4>${barber.name}</h4>
                        <div class="barber-sub">
                            <span class="barber-station-tag">${barber.station_name || 'Styling Station'}</span>
                            <span>&bull; ${barber.specialization || 'Senior Stylist'}</span>
                        </div>
                        <div class="barber-status-line">
                            <strong class="${isServicing ? 'active' : ''}">${statusText}</strong>
                            ${isServicing ? `(${barber.current_duration}s)` : ''}
                        </div>
                    </div>
                </div>
                <div class="barber-right">
                    <span class="barber-badge ${statusClass}">${barber.status}</span>
                    <div class="barber-totals">
                        <div>Total: <strong>${barber.total_service_time}s</strong></div>
                        <div>Served: <strong>${barber.total_clients || 0}</strong></div>
                    </div>
                </div>
            </div>
        `;
        container.insertAdjacentHTML('beforeend', card);
    });
}

// ----------------------------------------------------------------------
// Video Switching, Upload & Skeleton Toggle
// ----------------------------------------------------------------------

function toggleSkeletons() {
    fetch('/api/toggle_skeletons', { method: 'POST' })
        .then(res => res.json())
        .then(data => {
            const btn = document.getElementById('btn-toggle-skeletons');
            if (btn) {
                btn.classList.toggle('active', Boolean(data.show_skeletons));
            }
            showToast(`Pose overlay ${data.show_skeletons ? 'enabled' : 'disabled'}`);
        })
        .catch(() => showToast('Failed to toggle pose overlay', true));
}

function onVideoSelectChanged() {
    const selectedVideo = document.getElementById('video-select').value;
    fetch('/api/select_video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video: selectedVideo })
    })
        .then(res => res.json())
        .then(() => {
            document.getElementById('video-stream').src = `/video_feed?t=${Date.now()}`;
            showToast(`Switched feed to ${selectedVideo}`);
        })
        .catch(() => showToast('Failed to switch video feed', true));
}

function onUploadVideo(event) {
    const file = event.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    fetch('/api/upload_video', {
        method: 'POST',
        body: formData
    })
        .then(res => res.json())
        .then(data => {
            if (data.error) {
                showToast(data.error, true);
                return;
            }
            showToast('Footage uploaded. Starting analytics stream.');
            document.getElementById('video-stream').src = `/video_feed?t=${Date.now()}`;
        })
        .catch(() => showToast('Video upload failed', true));
}

setInterval(updateDashboard, 500);
updateDashboard();
