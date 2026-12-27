// PB-TV Spatial Intelligence Hub - Frontend Controller

let currentVideoName = "";
let currentZones = {};
let activeZoneKey = "station_1";
let isDrawing = false;
let startX = 0;
let startY = 0;

let bgImage = new Image();
let isLivePreview = false;
let livePreviewTimer = null;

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
            document.getElementById('barber-count').innerText = data.active_barbers_count ?? 0;
            document.getElementById('load-factor').innerText = data.load_factor || "0%";
            document.getElementById('turnaround-rate').innerText = data.turnaround_rate || "0.0/hr";

            syncVideoDropdown(data.available_videos, data.current_video);
            renderStations(data.stations || data.chairs || {});
            renderWaitingLounge(data.waiting || { count: 0, avg_wait_time: 0, queue: [] });
            renderStylists(data.barbers || {});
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

// ----------------------------------------------------------------------
// Calibration Studio & Canvas Logic
// ----------------------------------------------------------------------

function openCalibrationModal() {
    document.getElementById('calib-modal').style.display = 'flex';
    refreshCalibrationSnapshot();

    fetch(`/api/get_zones?video=${encodeURIComponent(currentVideoName)}`)
        .then(r => r.json())
        .then(data => {
            currentZones = data.zones || {};
            renderZoneEditorList();
            drawCalibrationCanvas();
        });
}

function closeCalibrationModal() {
    document.getElementById('calib-modal').style.display = 'none';
    if (isLivePreview) toggleLivePreview();
}

function refreshCalibrationSnapshot() {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = `/api/snapshot?t=${Date.now()}`;
    img.onload = () => {
        bgImage = img;
        drawCalibrationCanvas();
    };
}

function toggleLivePreview() {
    isLivePreview = !isLivePreview;
    const btn = document.getElementById('btn-live-preview');

    if (isLivePreview) {
        btn.style.background = 'var(--status-occupied)';
        btn.style.borderColor = 'var(--status-occupied)';
        btn.style.color = '#fff';
        btn.innerHTML = '<span>Freeze Frame</span>';
        livePreviewTimer = setInterval(refreshCalibrationSnapshot, 200);
    } else {
        btn.style.background = '';
        btn.style.borderColor = '';
        btn.style.color = '';
        btn.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
            <span>Live Preview</span>
        `;
        clearInterval(livePreviewTimer);
    }
}

function renderZoneEditorList() {
    const container = document.getElementById('zone-editor-list');
    container.innerHTML = '';

    const keys = Object.keys(currentZones);
    if (keys.length === 0) {
        container.innerHTML = '<div class="empty-state">No zones configured. Click "Add Zone" to create one.</div>';
        return;
    }

    if (!currentZones[activeZoneKey]) {
        activeZoneKey = keys[0];
    }

    keys.forEach(k => {
        const z = currentZones[k];
        const isActive = (k === activeZoneKey);

        const card = document.createElement('div');
        card.className = `zone-item-card ${isActive ? 'active' : ''}`;
        card.onclick = (e) => {
            if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT' && e.target.tagName !== 'BUTTON' && !e.target.closest('button')) {
                activeZoneKey = k;
                renderZoneEditorList();
                drawCalibrationCanvas();
            }
        };

        card.innerHTML = `
            <div class="zone-card-top">
                <span class="zone-key-label">${k}</span>
                <div class="zone-card-actions">
                    <select class="zone-select" onchange="onZoneTypeChange('${k}', this.value)">
                        <option value="service" ${z.type === 'service' ? 'selected' : ''}>Styling Station</option>
                        <option value="waiting" ${z.type === 'waiting' ? 'selected' : ''}>Waiting Lounge</option>
                    </select>
                    <button type="button" class="zone-delete-btn" title="Delete Zone" aria-label="Delete ${k}" onclick="deleteZone('${k}')">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                        </svg>
                    </button>
                </div>
            </div>
            <div>
                <label class="zone-field-label">Zone Name</label>
                <input type="text" class="zone-input" value="${z.name || ''}" placeholder="e.g. Station 01" oninput="onZoneNameChange('${k}', this.value)">
            </div>
            <div>
                <label class="zone-field-label">Stylist / Note</label>
                <input type="text" class="zone-input" value="${z.remarks || ''}" placeholder="e.g. Alex - Haircut &amp; Styling" oninput="onZoneRemarksChange('${k}', this.value)">
            </div>
        `;
        container.appendChild(card);
    });
}

function onZoneNameChange(key, val) {
    if (currentZones[key]) {
        currentZones[key].name = val;
        drawCalibrationCanvas();
    }
}

function onZoneRemarksChange(key, val) {
    if (currentZones[key]) {
        currentZones[key].remarks = val;
    }
}

function onZoneTypeChange(key, val) {
    if (currentZones[key]) {
        currentZones[key].type = val;
        drawCalibrationCanvas();
    }
}

function addNewZone() {
    let index = 1;
    while (currentZones[`station_${index}`] || currentZones[`zone_${index}`]) {
        index++;
    }
    const newKey = `station_${index}`;

    const xOffset = 50 + ((index * 45) % 400);
    const yOffset = 60 + ((index * 35) % 180);

    currentZones[newKey] = {
        name: `Station ${index.toString().padStart(2, '0')}`,
        type: "service",
        remarks: "Assigned Stylist",
        x1: xOffset,
        y1: yOffset,
        x2: Math.min(620, xOffset + 130),
        y2: Math.min(340, yOffset + 130)
    };

    activeZoneKey = newKey;
    renderZoneEditorList();
    drawCalibrationCanvas();

    const container = document.getElementById('zone-editor-list');
    if (container) {
        setTimeout(() => {
            container.scrollTop = container.scrollHeight;
        }, 50);
    }
}

function deleteZone(key) {
    if (confirm(`Delete "${currentZones[key]?.name || key}"?`)) {
        delete currentZones[key];
        const remaining = Object.keys(currentZones);
        activeZoneKey = remaining.length > 0 ? remaining[0] : "";
        renderZoneEditorList();
        drawCalibrationCanvas();
    }
}

const canvas = document.getElementById('calib-canvas');
const ctx = canvas.getContext('2d');

function drawCalibrationCanvas() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (bgImage && bgImage.complete && bgImage.naturalWidth > 0) {
        ctx.drawImage(bgImage, 0, 0, canvas.width, canvas.height);
    } else {
        ctx.fillStyle = '#090d16';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    Object.keys(currentZones).forEach(k => {
        const z = currentZones[k];
        if (z && z.x1 !== undefined) {
            const isService = (z.type === 'service');
            const isActive = (k === activeZoneKey);

            ctx.fillStyle = isService ? 'rgba(244, 63, 94, 0.28)' : 'rgba(56, 189, 248, 0.28)';
            ctx.strokeStyle = isActive ? '#ffffff' : (isService ? '#f43f5e' : '#38bdf8');
            ctx.lineWidth = isActive ? 2.5 : 1.5;

            const zw = z.x2 - z.x1;
            const zh = z.y2 - z.y1;
            ctx.fillRect(z.x1, z.y1, zw, zh);
            ctx.strokeRect(z.x1, z.y1, zw, zh);

            const labelText = z.name || k;
            ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
            const textWidth = ctx.measureText(labelText).width;

            ctx.fillStyle = isActive ? 'rgba(15, 23, 42, 0.92)' : 'rgba(15, 23, 42, 0.78)';
            ctx.fillRect(z.x1, z.y1 - 22, textWidth + 14, 22);

            ctx.fillStyle = '#f8fafc';
            ctx.fillText(labelText, z.x1 + 7, z.y1 - 7);
        }
    });
}

canvas.addEventListener('mousedown', (e) => {
    if (!activeZoneKey || !currentZones[activeZoneKey]) return;
    const rect = canvas.getBoundingClientRect();
    startX = (e.clientX - rect.left) * (canvas.width / rect.width);
    startY = (e.clientY - rect.top) * (canvas.height / rect.height);
    isDrawing = true;
});

canvas.addEventListener('mousemove', (e) => {
    if (!isDrawing) return;
    const rect = canvas.getBoundingClientRect();
    const currX = (e.clientX - rect.left) * (canvas.width / rect.width);
    const currY = (e.clientY - rect.top) * (canvas.height / rect.height);

    drawCalibrationCanvas();

    ctx.strokeStyle = '#38bdf8';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 2;
    ctx.strokeRect(
        Math.min(startX, currX),
        Math.min(startY, currY),
        Math.abs(currX - startX),
        Math.abs(currY - startY)
    );
    ctx.setLineDash([]);
});

canvas.addEventListener('mouseup', (e) => {
    if (!isDrawing || !activeZoneKey || !currentZones[activeZoneKey]) return;
    isDrawing = false;
    const rect = canvas.getBoundingClientRect();
    const endX = (e.clientX - rect.left) * (canvas.width / rect.width);
    const endY = (e.clientY - rect.top) * (canvas.height / rect.height);

    const x1 = Math.round(Math.min(startX, endX));
    const y1 = Math.round(Math.min(startY, endY));
    const x2 = Math.round(Math.max(startX, endX));
    const y2 = Math.round(Math.max(startY, endY));

    if (x2 - x1 > 20 && y2 - y1 > 20) {
        currentZones[activeZoneKey].x1 = x1;
        currentZones[activeZoneKey].y1 = y1;
        currentZones[activeZoneKey].x2 = x2;
        currentZones[activeZoneKey].y2 = y2;
        drawCalibrationCanvas();
    }
});

function saveCalibrationZones() {
    fetch('/api/save_zones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video: currentVideoName, zones: currentZones })
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) {
                showToast(data.error, true);
                return;
            }
            showToast('Zone configurations saved and applied.');
            closeCalibrationModal();
        })
        .catch(() => showToast('Failed to save zone configurations', true));
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        const modal = document.getElementById('calib-modal');
        if (modal && modal.style.display === 'flex') {
            closeCalibrationModal();
        }
    }
});

setInterval(updateDashboard, 500);
updateDashboard();
