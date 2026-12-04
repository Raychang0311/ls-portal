/**
 * L>S Portal — 共用相簿檢視抽屜、批次勾選多張原圖下載與全螢幕滑動燈箱
 * （Phase 1「相簿備份」分頁與 Phase 2「揪團大事記」100% 共用）
 */
window.PortalAlbumViewer = (function() {
    const { callGasApi, escapeHtml, escapeHtmlAttr, openExternalUrl } = window.PortalApi;

    const MAX_BATCH_SELECT = 15;
    const albumCache = new Map();

    let currentFolderId = '';
    let currentMeta = null;
    let currentAlbum = null;
    let loadingToken = 0;

    let selectMode = false;
    let selectedIds = new Set();
    let batchBusy = false;

    let lbIndex = -1;
    let lbTouchStartX = 0;
    let lbTouchStartY = 0;
    let lbEventsBound = false;

    const MIN_ZOOM = 1;
    const MAX_ZOOM = 4;
    let zoomScale = 1;
    let panX = 0;
    let panY = 0;
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let dragMode = ''; // '' | 'pan' | 'pinch' | 'swipe'
    let panStartX = 0;
    let panStartY = 0;
    let panOriginX = 0;
    let panOriginY = 0;
    let lastTapTime = 0;
    let mouseDragging = false;

    function clampZoom(val) {
        return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(val * 100) / 100));
    }

    function clampPan() {
        const imgEl = document.getElementById('albumLbImg');
        if (!imgEl || zoomScale <= 1) {
            panX = 0;
            panY = 0;
            return;
        }
        const maxX = Math.max(0, (imgEl.offsetWidth * (zoomScale - 1)) / 2 + 40);
        const maxY = Math.max(0, (imgEl.offsetHeight * (zoomScale - 1)) / 2 + 40);
        panX = Math.max(-maxX, Math.min(maxX, panX));
        panY = Math.max(-maxY, Math.min(maxY, panY));
    }

    function applyZoomTransform(animate) {
        const imgEl = document.getElementById('albumLbImg');
        const pctEl = document.getElementById('albumLbZoomPct');
        clampPan();
        if (imgEl) {
            imgEl.style.transition = animate ? 'transform 160ms ease' : 'none';
            imgEl.style.transform = `translate3d(${panX.toFixed(1)}px, ${panY.toFixed(1)}px, 0) scale(${zoomScale})`;
            imgEl.classList.toggle('is-zoomed', zoomScale > 1.01);
            imgEl.classList.toggle('is-dragging', mouseDragging || dragMode === 'pan');
        }
        if (pctEl) {
            pctEl.textContent = Math.round(zoomScale * 100) + '%';
        }
    }

    function resetZoom(animate) {
        zoomScale = 1;
        panX = 0;
        panY = 0;
        applyZoomTransform(Boolean(animate));
    }

    function zoomBy(delta) {
        const next = clampZoom(zoomScale + delta);
        zoomScale = next;
        if (zoomScale <= 1) {
            panX = 0;
            panY = 0;
        }
        applyZoomTransform(true);
    }

    function getTouchDist(t1, t2) {
        return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    }

    function bindGlobalEvents() {
        if (lbEventsBound) return;
        lbEventsBound = true;

        document.addEventListener('keydown', e => {
            const lb = document.getElementById('albumLightbox');
            if (!lb || !lb.classList.contains('active')) return;
            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                stepLightbox(-1);
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                stepLightbox(1);
            } else if (e.key === '+' || e.key === '=') {
                e.preventDefault();
                zoomBy(0.5);
            } else if (e.key === '-') {
                e.preventDefault();
                zoomBy(-0.5);
            } else if (e.key === '0') {
                e.preventDefault();
                resetZoom(true);
            }
        });

        const stage = document.getElementById('albumLbStage');
        const imgEl = document.getElementById('albumLbImg');
        if (stage) {
            stage.addEventListener('wheel', e => {
                const lb = document.getElementById('albumLightbox');
                if (!lb || !lb.classList.contains('active')) return;
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.35 : -0.35;
                zoomBy(delta);
            }, { passive: false });

            stage.addEventListener('touchstart', e => {
                if (!e.touches) return;
                if (e.touches.length === 2) {
                    dragMode = 'pinch';
                    pinchStartDist = getTouchDist(e.touches[0], e.touches[1]);
                    pinchStartScale = zoomScale;
                    return;
                }
                if (e.touches.length === 1) {
                    const t = e.touches[0];
                    lbTouchStartX = t.clientX;
                    lbTouchStartY = t.clientY;
                    if (zoomScale > 1.01) {
                        dragMode = 'pan';
                        panStartX = t.clientX;
                        panStartY = t.clientY;
                        panOriginX = panX;
                        panOriginY = panY;
                    } else {
                        dragMode = 'swipe';
                    }
                }
            }, { passive: true });

            stage.addEventListener('touchmove', e => {
                if (!e.touches) return;
                if (e.touches.length === 2 && dragMode === 'pinch' && pinchStartDist > 0) {
                    e.preventDefault();
                    const curDist = getTouchDist(e.touches[0], e.touches[1]);
                    zoomScale = clampZoom(pinchStartScale * (curDist / pinchStartDist));
                    applyZoomTransform(false);
                    return;
                }
                if (e.touches.length === 1 && dragMode === 'pan' && zoomScale > 1.01) {
                    e.preventDefault();
                    const t = e.touches[0];
                    panX = panOriginX + (t.clientX - panStartX);
                    panY = panOriginY + (t.clientY - panStartY);
                    applyZoomTransform(false);
                }
            }, { passive: false });

            stage.addEventListener('touchend', e => {
                if (!e.changedTouches || e.changedTouches.length === 0) return;
                if (dragMode === 'pinch') {
                    if (!e.touches || e.touches.length === 0) {
                        dragMode = '';
                        if (zoomScale < 1.05) resetZoom(true);
                    }
                    return;
                }
                const t = e.changedTouches[0];
                const dx = t.clientX - lbTouchStartX;
                const dy = t.clientY - lbTouchStartY;

                if (dragMode === 'swipe' && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                    stepLightbox(dx < 0 ? 1 : -1);
                    dragMode = '';
                    return;
                }

                // 雙擊圖片快速切換 1x <-> 2.5x 縮放
                if (Math.abs(dx) < 12 && Math.abs(dy) < 12 && e.target === imgEl) {
                    const now = Date.now();
                    if (now - lastTapTime < 280) {
                        lastTapTime = 0;
                        if (zoomScale > 1.05) resetZoom(true);
                        else {
                            zoomScale = 2.5;
                            applyZoomTransform(true);
                        }
                    } else {
                        lastTapTime = now;
                    }
                }
                dragMode = '';
                applyZoomTransform(false);
            }, { passive: true });
        }

        if (imgEl) {
            imgEl.addEventListener('dblclick', e => {
                e.preventDefault();
                if (zoomScale > 1.05) resetZoom(true);
                else {
                    zoomScale = 2.5;
                    applyZoomTransform(true);
                }
            });

            imgEl.addEventListener('mousedown', e => {
                if (zoomScale <= 1.01 || e.button !== 0) return;
                e.preventDefault();
                mouseDragging = true;
                panStartX = e.clientX;
                panStartY = e.clientY;
                panOriginX = panX;
                panOriginY = panY;
                applyZoomTransform(false);
            });

            window.addEventListener('mousemove', e => {
                if (!mouseDragging) return;
                panX = panOriginX + (e.clientX - panStartX);
                panY = panOriginY + (e.clientY - panStartY);
                applyZoomTransform(false);
            });

            window.addEventListener('mouseup', () => {
                if (!mouseDragging) return;
                mouseDragging = false;
                applyZoomTransform(false);
            });
        }
    }

    function open(folderId, meta) {
        const cleanId = String(folderId || '').trim();
        if (!cleanId) return;
        bindGlobalEvents();

        currentFolderId = cleanId;
        currentMeta = Object.assign({ name: '活動相簿', category: '', displayDate: '', folderUrl: 'https://drive.google.com/drive/folders/' + cleanId + '?usp=drive_link' }, meta || {});
        selectMode = false;
        selectedIds.clear();
        batchBusy = false;

        const overlay = document.getElementById('albumViewerOverlay');
        const body = document.getElementById('albumViewerBody');
        if (!overlay) return;

        overlay.classList.add('is-open');
        document.body.style.overflow = 'hidden';
        if (body) body.scrollTop = 0;

        renderHeader();
        updateBatchBar();

        const panel = document.getElementById('albumViewerPanel');
        if (panel && window.PortalApi.syncDetailDrawerOffset) {
            window.PortalApi.syncDetailDrawerOffset(panel);
        }

        if (albumCache.has(cleanId)) {
            currentAlbum = albumCache.get(cleanId);
            renderHeader();
            renderMediaGrid();
            return;
        }

        currentAlbum = null;
        fetchAlbum(cleanId, false);
    }

    function close() {
        if (batchBusy) return;
        const overlay = document.getElementById('albumViewerOverlay');
        if (overlay) overlay.classList.remove('is-open');
        const body = document.getElementById('albumViewerBody');
        if (body) body.scrollTop = 0;
        selectMode = false;
        selectedIds.clear();
        revokeActiveBatchBlobUrls();
        updateBatchBar();
        if (!document.querySelector('.drawer-overlay.is-open')) {
            document.body.style.overflow = '';
        }
    }

    function handleOverlayClick(event) {
        if (event && event.target === document.getElementById('albumViewerOverlay')) {
            close();
        }
    }

    function refresh() {
        if (!currentFolderId || batchBusy) return;
        selectMode = false;
        selectedIds.clear();
        updateBatchBar();
        fetchAlbum(currentFolderId, true);
    }

    function fetchAlbum(folderId, forceRefresh) {
        const token = ++loadingToken;
        const loadingEl = document.getElementById('albumViewerLoading');
        const gridEl = document.getElementById('albumMediaGrid');
        const refreshBtn = document.getElementById('albumRefreshBtn');

        if (loadingEl) loadingEl.style.display = 'flex';
        if (gridEl) gridEl.innerHTML = '';
        if (refreshBtn) refreshBtn.classList.add('is-spinning');

        callGasApi('groupHistory', 'getHistoryAlbum', {
            folderId: folderId,
            forceRefresh: forceRefresh ? '1' : ''
        }, res => {
            if (token !== loadingToken) return;
            if (loadingEl) loadingEl.style.display = 'none';
            if (refreshBtn) refreshBtn.classList.remove('is-spinning');

            if (!res || res.success === false || !Array.isArray(res.items)) {
                if (gridEl) {
                    gridEl.innerHTML = `<div class="empty-panel" style="grid-column:1/-1;"><div class="empty-emoji">⚠️</div><div class="empty-title">無法載入相簿內容</div><div class="empty-desc">${escapeHtml((res && res.error) || '請確認資料夾共用權限設定')}</div></div>`;
                }
                return;
            }

            currentAlbum = res;
            albumCache.set(folderId, res);
            renderHeader();
            renderMediaGrid();
        }, err => {
            if (token !== loadingToken) return;
            if (loadingEl) loadingEl.style.display = 'none';
            if (refreshBtn) refreshBtn.classList.remove('is-spinning');
            if (gridEl) {
                gridEl.innerHTML = `<div class="empty-panel" style="grid-column:1/-1;"><div class="empty-emoji">⚠️</div><div class="empty-title">連線失敗</div><div class="empty-desc">${escapeHtml(err)}</div></div>`;
            }
        }, { preferGet: true });
    }

    function renderHeader() {
        const titleEl = document.getElementById('albumViewerTitle');
        const catEl = document.getElementById('albumViewerCatPill');
        const countEl = document.getElementById('albumViewerCountPill');
        const subEl = document.getElementById('albumViewerSub');
        const driveBtn = document.getElementById('albumOpenDriveBtn');

        const name = (currentAlbum && currentAlbum.folderName) || (currentMeta && currentMeta.name) || '活動相簿';
        const cat = (currentMeta && currentMeta.category) || '相簿備份';
        const dateStr = (currentMeta && currentMeta.displayDate) || '';
        const total = currentAlbum ? currentAlbum.items.length : (currentMeta && currentMeta.mediaCount ? currentMeta.mediaCount : null);
        const folderUrl = (currentAlbum && currentAlbum.folderUrl) || (currentMeta && currentMeta.folderUrl) || '';

        if (titleEl) titleEl.textContent = name;
        if (catEl) catEl.textContent = `📁 ${cat}`;
        if (countEl) countEl.textContent = total !== null ? `${total} 個檔案` : '載入中';
        if (subEl) subEl.textContent = dateStr ? `更新日期：${dateStr}` : '點選相片可全螢幕滑動檢視或下載';
        if (driveBtn && folderUrl) {
            driveBtn.href = folderUrl;
            driveBtn.onclick = e => openExternalUrl(e, folderUrl);
        }

        const panel = document.getElementById('albumViewerPanel');
        if (panel && window.PortalApi.syncDetailDrawerOffset) {
            window.PortalApi.syncDetailDrawerOffset(panel);
        }
    }

    function renderMediaGrid() {
        const gridEl = document.getElementById('albumMediaGrid');
        if (!gridEl) return;

        const items = (currentAlbum && Array.isArray(currentAlbum.items)) ? currentAlbum.items : [];
        gridEl.classList.toggle('is-select-mode', selectMode);

        if (items.length === 0) {
            gridEl.innerHTML = '<div class="empty-panel" style="grid-column:1/-1;"><div class="empty-emoji">🖼️</div><div class="empty-title">此資料夾目前沒有圖片或影片</div><div class="empty-desc">僅顯示此資料夾第一層的圖片與影片檔案。</div></div>';
            return;
        }

        gridEl.innerHTML = items.map((item, idx) => {
            const isSel = selectedIds.has(item.id);
            const videoBadge = item.isVideo ? '<span class="album-video-badge">▶ 影片</span>' : '';
            const checkHtml = selectMode
                ? (item.isVideo
                    ? '<span class="album-select-disabled" title="影片請單獨開啟下載">影片</span>'
                    : `<span class="album-select-check ${isSel ? 'is-checked' : ''}" aria-hidden="true">${isSel ? '✓' : ''}</span>`)
                : '';
            return `
                <button type="button"
                        class="album-media-tile ${isSel ? 'is-selected' : ''} ${item.isVideo ? 'is-video' : ''}"
                        data-media-idx="${idx}"
                        onclick="PortalAlbumViewer.handleTileClick(${idx})"
                        aria-label="${escapeHtmlAttr(item.name || ('第 ' + (idx + 1) + ' 張'))}">
                    <img src="${escapeHtmlAttr(item.thumbUrl)}"
                         alt="${escapeHtmlAttr(item.name || '')}"
                         loading="lazy"
                         referrerpolicy="no-referrer">
                    ${videoBadge}
                    ${checkHtml}
                </button>`;
        }).join('');
    }

    function handleTileClick(idx) {
        const items = (currentAlbum && currentAlbum.items) || [];
        const item = items[idx];
        if (!item) return;

        if (!selectMode) {
            openLightbox(idx);
            return;
        }

        if (item.isVideo) {
            if (window.Swal) {
                Swal.fire({ icon: 'info', title: '影片不支援批次下載', text: '請關閉批次模式後點擊該影片單獨開啟或前往 Drive 原資料夾下載。', confirmButtonColor: '#3a6e59' });
            }
            return;
        }

        if (selectedIds.has(item.id)) {
            selectedIds.delete(item.id);
        } else {
            if (selectedIds.size >= MAX_BATCH_SELECT) {
                if (window.Swal) {
                    Swal.fire({ icon: 'warning', title: `單次最多選擇 ${MAX_BATCH_SELECT} 張`, text: '為確保手機與瀏覽器下載順暢，請分批下載或直接點擊「📂 Drive 原資料夾」檢視整本。', confirmButtonColor: '#3a6e59' });
                }
                return;
            }
            selectedIds.add(item.id);
        }
        renderMediaGrid();
        updateBatchBar();
    }

    function toggleSelectMode() {
        if (batchBusy) return;
        const items = (currentAlbum && currentAlbum.items) || [];
        if (!selectMode && items.filter(i => !i.isVideo).length === 0) {
            if (window.Swal) {
                Swal.fire({ icon: 'info', title: '沒有可批次下載的圖片', text: '此相簿目前沒有圖片檔案可供勾選。', confirmButtonColor: '#3a6e59' });
            }
            return;
        }
        selectMode = !selectMode;
        if (!selectMode) selectedIds.clear();
        renderMediaGrid();
        updateBatchBar();
    }

    function selectTopImages() {
        if (batchBusy || !currentAlbum) return;
        selectedIds.clear();
        const imgs = (currentAlbum.items || []).filter(i => !i.isVideo).slice(0, MAX_BATCH_SELECT);
        imgs.forEach(i => selectedIds.add(i.id));
        renderMediaGrid();
        updateBatchBar();
    }

    function clearSelection() {
        if (batchBusy) return;
        selectedIds.clear();
        renderMediaGrid();
        updateBatchBar();
    }

    function updateBatchBar() {
        const toggleBtn = document.getElementById('albumBatchToggleBtn');
        const bar = document.getElementById('albumBatchBar');
        const countEl = document.getElementById('albumBatchCount');
        const dlBtn = document.getElementById('albumBatchDownloadBtn');
        const progressEl = document.getElementById('albumBatchProgress');

        if (toggleBtn) {
            toggleBtn.classList.toggle('is-active', selectMode);
            toggleBtn.textContent = selectMode ? '✕ 取消多選' : '☑️ 批次下載';
            toggleBtn.disabled = batchBusy;
        }
        if (bar) {
            bar.style.display = selectMode ? 'flex' : 'none';
        }
        if (countEl) {
            countEl.textContent = `已選 ${selectedIds.size} / ${MAX_BATCH_SELECT} 張`;
        }
        if (dlBtn) {
            dlBtn.disabled = batchBusy || selectedIds.size === 0;
            dlBtn.textContent = batchBusy ? '讀取中...' : `⬇️ 下載相片 (${selectedIds.size} 張)`;
        }
        if (progressEl && !batchBusy) {
            progressEl.style.display = 'none';
            progressEl.textContent = '';
        }
    }

    const BATCH_FETCH_CONCURRENCY = 3;
    const SEQ_DOWNLOAD_DELAY_MS = 280;
    let activeBatchBlobUrls = [];
    let seqDownloading = false;

    function revokeActiveBatchBlobUrls() {
        if (activeBatchBlobUrls.length) {
            activeBatchBlobUrls.forEach(u => {
                try { URL.revokeObjectURL(u); } catch (e) {}
            });
            activeBatchBlobUrls = [];
        }
    }

    function isLineInAppBrowser() {
        try {
            if (window.liff && typeof liff.isInClient === 'function' && liff.isInClient()) {
                return true;
            }
        } catch (e) {}
        return /Line\//i.test(navigator.userAgent || '');
    }

    function isIOSDevice() {
        const ua = navigator.userAgent || '';
        return /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    }

    function formatFileBytes(bytes) {
        const n = Number(bytes) || 0;
        if (n < 1024) return n + ' B';
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
        return (n / (1024 * 1024)).toFixed(2) + ' MB';
    }

    function mimeToFileExt(mimeType) {
        const m = String(mimeType || '').toLowerCase();
        if (m.includes('png')) return '.png';
        if (m.includes('webp')) return '.webp';
        if (m.includes('gif')) return '.gif';
        if (m.includes('heic')) return '.heic';
        if (m.includes('heif')) return '.heif';
        return '.jpg';
    }

    function sanitizeBatchFileName(rawName, mimeType, usedNames, fallbackId) {
        let fname = String(rawName || (fallbackId + mimeToFileExt(mimeType))).replace(/[\\/:*?"<>|]/g, '_').trim();
        if (!fname) fname = fallbackId + mimeToFileExt(mimeType);
        if (!/\.[a-zA-Z0-9]{2,5}$/.test(fname)) {
            fname += mimeToFileExt(mimeType);
        }
        if (!usedNames.has(fname)) {
            usedNames.add(fname);
            return fname;
        }
        const dot = fname.lastIndexOf('.');
        const base = dot > 0 ? fname.slice(0, dot) : fname;
        const ext = dot > 0 ? fname.slice(dot) : mimeToFileExt(mimeType);
        let idx = 2;
        let candidate = `${base}_${idx}${ext}`;
        while (usedNames.has(candidate)) {
            idx++;
            candidate = `${base}_${idx}${ext}`;
        }
        usedNames.add(candidate);
        return candidate;
    }

    function base64ToUint8Array(base64) {
        const bin = atob(base64);
        const len = bin.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return bytes;
    }

    function canShareImageFiles(files) {
        try {
            return Boolean(
                navigator.share &&
                typeof navigator.canShare === 'function' &&
                Array.isArray(files) &&
                files.length > 0 &&
                navigator.canShare({ files: files })
            );
        } catch (e) {
            return false;
        }
    }

    function triggerBlobDownload(blobUrl, filename) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = filename;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 1200);
    }

    async function downloadImagesSequentially(entries, btnEl) {
        if (seqDownloading || !entries || !entries.length) return;
        seqDownloading = true;
        const origLabel = btnEl ? btnEl.textContent : '';
        if (btnEl) btnEl.disabled = true;
        try {
            for (let i = 0; i < entries.length; i++) {
                const entry = entries[i];
                if (btnEl) btnEl.textContent = `⬇️ 正在下載 ${i + 1} / ${entries.length} 張...`;
                triggerBlobDownload(entry.blobUrl, entry.name);
                if (i < entries.length - 1) {
                    await new Promise(r => setTimeout(r, SEQ_DOWNLOAD_DELAY_MS));
                }
            }
        } finally {
            seqDownloading = false;
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.textContent = origLabel;
            }
        }
    }

    function buildExternalDownloadUrl(albumName, targets, folderId) {
        const url = new URL('./portal/download.html', window.location.href);
        url.searchParams.set('album', albumName);
        url.searchParams.set('ids', targets.map(t => t.id).join(','));
        if (folderId) url.searchParams.set('folder', folderId);
        return url.toString();
    }

    function fetchSingleAlbumBlobOnce(fileId) {
        return new Promise((resolve, reject) => {
            callGasApi('groupHistory', 'getAlbumFileBlob', {
                fileId: fileId
            }, res => {
                if (res && res.success && res.base64) {
                    resolve(res);
                } else {
                    reject(new Error((res && res.error) || '無法讀取原圖'));
                }
            }, err => reject(new Error(String(err || '連線失敗'))), { preferGet: true });
        });
    }

    async function fetchSingleAlbumBlobWithRetry(fileId) {
        try {
            return await fetchSingleAlbumBlobOnce(fileId);
        } catch (firstErr) {
            if (/12MB|僅支援圖片|無效/.test(firstErr.message || '')) {
                throw firstErr;
            }
            await new Promise(r => setTimeout(r, 450));
            return await fetchSingleAlbumBlobOnce(fileId);
        }
    }

    async function downloadSelectedBatch() {
        if (batchBusy || selectedIds.size === 0 || !currentAlbum) return;

        const targets = (currentAlbum.items || []).filter(i => !i.isVideo && selectedIds.has(i.id));
        if (!targets.length) return;

        const albumName = (currentAlbum.folderName || (currentMeta && currentMeta.name) || 'LS_Album').trim() || 'LS_Album';

        // LINE 內建瀏覽器（LIFF WebView）會封鎖多圖本機下載，直接轉導至手機外部瀏覽器完成多張原圖下載
        if (isLineInAppBrowser()) {
            const handoffUrl = buildExternalDownloadUrl(albumName, targets, currentFolderId);
            openExternalUrl(null, handoffUrl);

            if (window.Swal) {
                const safeUrl = escapeHtmlAttr(handoffUrl);
                Swal.fire({
                    icon: 'info',
                    title: `已轉導至外部瀏覽器 (${targets.length} 張)`,
                    html: `<p style="margin:0 0 14px;font-size:0.9rem;color:#475569;line-height:1.58;">
                               已開啟手機外部瀏覽器（Safari / Chrome）為您直接下載多張原圖，免壓縮 ZIP、也不會在 Google Drive 建立暫存檔。
                           </p>
                           <a href="${safeUrl}" target="_blank" rel="noopener noreferrer"
                              onclick="PortalApi.openExternalUrl(event, this.href)"
                              style="display:inline-flex;align-items:center;justify-content:center;gap:6px;width:100%;min-height:44px;border-radius:12px;background:#3a6e59;color:#ffffff;font-weight:700;font-size:0.95rem;text-decoration:none;">
                              🚀 前往外部瀏覽器下載相片
                           </a>`,
                    showConfirmButton: false,
                    showCloseButton: true
                });
            }
            return;
        }

        batchBusy = true;
        revokeActiveBatchBlobUrls();
        updateBatchBar();

        const progressEl = document.getElementById('albumBatchProgress');
        const setProgressText = msg => {
            if (progressEl) {
                progressEl.style.display = 'block';
                progressEl.textContent = msg;
            }
        };

        const total = targets.length;
        setProgressText(`正在讀取原圖 0 / ${total} 張（0%）...`);

        try {
            const results = new Array(total);
            let completed = 0;
            let nextIdx = 0;

            async function worker() {
                while (nextIdx < total) {
                    const idx = nextIdx++;
                    const item = targets[idx];
                    try {
                        const data = await fetchSingleAlbumBlobWithRetry(item.id);
                        results[idx] = { ok: true, item: item, data: data };
                    } catch (err) {
                        results[idx] = { ok: false, item: item, error: err && err.message ? err.message : '讀取失敗' };
                    }
                    completed++;
                    const pct = Math.round((completed / total) * 100);
                    setProgressText(`正在讀取原圖 ${completed} / ${total} 張（${pct}%）...`);
                }
            }

            const pool = [];
            const poolSize = Math.min(BATCH_FETCH_CONCURRENCY, total);
            for (let w = 0; w < poolSize; w++) pool.push(worker());
            await Promise.all(pool);

            const usedNames = new Set();
            const readyEntries = [];
            const skippedItems = [];
            let totalBytes = 0;

            for (let i = 0; i < results.length; i++) {
                const r = results[i];
                if (!r || !r.ok) {
                    skippedItems.push({
                        item: targets[i],
                        reason: (r && r.error) || '讀取失敗'
                    });
                    continue;
                }
                const d = r.data;
                const fname = sanitizeBatchFileName(d.name || r.item.name, d.mimeType || r.item.mimeType, usedNames, d.id);
                const bytes = base64ToUint8Array(d.base64);
                const mime = d.mimeType || r.item.mimeType || 'image/jpeg';
                const blob = new Blob([bytes], { type: mime });
                const blobUrl = URL.createObjectURL(blob);
                activeBatchBlobUrls.push(blobUrl);

                let fileObj = null;
                try {
                    fileObj = new File([bytes], fname, { type: mime });
                } catch (e) {}

                totalBytes += bytes.byteLength;
                readyEntries.push({
                    id: d.id,
                    name: fname,
                    mimeType: mime,
                    size: bytes.byteLength,
                    blobUrl: blobUrl,
                    file: fileObj
                });
            }

            if (readyEntries.length === 0) {
                throw new Error('勾選的相片超過單張 12MB 上限或無法讀取，請改用單張下載或前往 Drive 原資料夾。');
            }

            const readyCount = readyEntries.length;
            const sizeLabel = formatFileBytes(totalBytes);
            const imageFiles = readyEntries.map(x => x.file).filter(Boolean);
            const shareSupported = canShareImageFiles(imageFiles);
            const isIOS = isIOSDevice();

            if (!shareSupported) {
                downloadImagesSequentially(readyEntries, null);
            }

            if (window.Swal) {
                const skippedHtml = skippedItems.length > 0
                    ? `<div style="margin:0 0 12px;padding:10px 12px;border-radius:10px;background:#fef3c7;color:#78350f;font-size:0.82rem;text-align:left;line-height:1.5;">
                           另有 ${skippedItems.length} 張略過（超過 12MB 或讀取失敗）：
                           ${skippedItems.map(s => `<div style="margin-top:4px;display:flex;justify-content:space-between;gap:8px;">
                               <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(s.item.name || s.item.id)}</span>
                               <a href="${escapeHtmlAttr(s.item.downloadUrl)}" target="_blank" rel="noopener noreferrer" style="flex-shrink:0;color:#3a6e59;font-weight:700;text-decoration:none;">單張下載 ↗</a>
                           </div>`).join('')}
                       </div>`
                    : '';

                const primaryStyle = 'display:inline-flex;align-items:center;justify-content:center;gap:6px;width:100%;min-height:44px;margin-bottom:10px;border:none;border-radius:12px;background:#3a6e59;color:#ffffff;font-weight:700;font-size:0.95rem;cursor:pointer;';
                const secondaryStyle = 'display:inline-flex;align-items:center;justify-content:center;gap:6px;width:100%;min-height:44px;border:1px solid rgba(22,34,29,0.16);border-radius:12px;background:#ffffff;color:#16221d;font-weight:700;font-size:0.94rem;cursor:pointer;';

                let summaryNote = '';
                let buttonsHtml = '';

                if (shareSupported && isIOS) {
                    summaryNote = `已備妥 ${readyCount} 張原圖（${sizeLabel}），免解壓 ZIP。點選下方按鈕後選擇「儲存 ${readyCount} 張影像」，即可直接存進照片 App。`;
                    buttonsHtml = `
                        <button type="button" id="swalAlbumShareBtn" style="${primaryStyle}">📲 一次儲存 ${readyCount} 張相片至相簿</button>
                        <button type="button" id="swalAlbumSeqBtn" style="${secondaryStyle}">⬇️ 改以逐張下載原圖（${readyCount} 張）</button>`;
                } else if (shareSupported) {
                    summaryNote = `已備妥 ${readyCount} 張原圖（${sizeLabel}），免解壓 ZIP。點選下方即可一次下載全部原圖（若瀏覽器詢問多檔權限請點「允許」）。`;
                    buttonsHtml = `
                        <button type="button" id="swalAlbumSeqBtn" style="${primaryStyle}">⬇️ 一次下載 ${readyCount} 張原圖（${sizeLabel}）</button>
                        <button type="button" id="swalAlbumShareBtn" style="${secondaryStyle}">📲 透過系統分享 ${readyCount} 張相片</button>`;
                } else {
                    summaryNote = `已開始逐張下載 ${readyCount} 張原圖（共 ${sizeLabel}），免解壓 ZIP。若瀏覽器詢問「允許下載多個檔案」，請點選「允許」。`;
                    buttonsHtml = `
                        <button type="button" id="swalAlbumSeqBtn" style="${primaryStyle.replace('margin-bottom:10px;', '')}">⬇️ 重新下載全部 ${readyCount} 張原圖</button>`;
                }

                Swal.fire({
                    icon: 'success',
                    title: `原圖準備完成 (${readyCount} 張)`,
                    html: `<p style="margin:0 0 12px;font-size:0.89rem;color:#475569;line-height:1.58;">${escapeHtml(summaryNote)}</p>
                           ${skippedHtml}
                           ${buttonsHtml}`,
                    showConfirmButton: false,
                    showCloseButton: true,
                    didOpen: () => {
                        const seqBtn = document.getElementById('swalAlbumSeqBtn');
                        if (seqBtn) {
                            seqBtn.addEventListener('click', () => {
                                downloadImagesSequentially(readyEntries, seqBtn);
                            });
                        }
                        const shareBtn = document.getElementById('swalAlbumShareBtn');
                        if (shareBtn) {
                            shareBtn.addEventListener('click', async () => {
                                shareBtn.disabled = true;
                                try {
                                    await navigator.share({ files: imageFiles, title: albumName });
                                } catch (shareErr) {
                                    if (shareErr && shareErr.name !== 'AbortError') {
                                        downloadImagesSequentially(readyEntries, seqBtn);
                                    }
                                } finally {
                                    shareBtn.disabled = false;
                                }
                            });
                        }
                    }
                });
            }
        } catch (err) {
            if (window.Swal) {
                Swal.fire({ icon: 'error', title: '批次下載失敗', text: err.message || String(err), confirmButtonColor: '#3a6e59' });
            }
        } finally {
            batchBusy = false;
            updateBatchBar();
        }
    }


    // =========================================================================
    // 全螢幕相片滑動燈箱
    // =========================================================================
    function openLightbox(idx) {
        const items = (currentAlbum && currentAlbum.items) || [];
        if (!items.length || idx < 0 || idx >= items.length) return;
        lbIndex = idx;
        resetZoom(false);
        renderLightbox();
        const lb = document.getElementById('albumLightbox');
        if (lb) lb.classList.add('active');
    }

    function closeLightbox() {
        const lb = document.getElementById('albumLightbox');
        if (lb) lb.classList.remove('active');
        resetZoom(false);
        lbIndex = -1;
    }

    function stepLightbox(delta) {
        const items = (currentAlbum && currentAlbum.items) || [];
        if (!items.length) return;
        lbIndex = (lbIndex + delta + items.length) % items.length;
        resetZoom(false);
        renderLightbox();
    }

    function renderLightbox() {
        const items = (currentAlbum && currentAlbum.items) || [];
        const item = items[lbIndex];
        if (!item) return;

        const counterEl = document.getElementById('albumLbCounter');
        const nameEl = document.getElementById('albumLbName');
        const imgEl = document.getElementById('albumLbImg');
        const videoNoticeEl = document.getElementById('albumLbVideoNotice');
        const dlBtn = document.getElementById('albumLbDownloadBtn');
        const driveBtn = document.getElementById('albumLbDriveBtn');
        const prevBtn = document.getElementById('albumLbPrevBtn');
        const nextBtn = document.getElementById('albumLbNextBtn');

        if (counterEl) counterEl.textContent = `${lbIndex + 1} / ${items.length}`;
        if (nameEl) nameEl.textContent = item.name || '';
        if (imgEl) {
            imgEl.src = item.fullUrl;
            imgEl.alt = item.name || '';
        }
        if (videoNoticeEl) {
            videoNoticeEl.style.display = item.isVideo ? 'inline-flex' : 'none';
            videoNoticeEl.href = item.viewUrl;
            videoNoticeEl.onclick = e => openExternalUrl(e, item.viewUrl);
        }
        if (dlBtn) {
            dlBtn.href = item.downloadUrl;
            dlBtn.onclick = e => openExternalUrl(e, item.downloadUrl);
        }
        if (driveBtn) {
            driveBtn.href = item.viewUrl;
            driveBtn.onclick = e => openExternalUrl(e, item.viewUrl);
        }
        const multi = items.length > 1;
        if (prevBtn) prevBtn.style.display = multi ? 'inline-flex' : 'none';
        if (nextBtn) nextBtn.style.display = multi ? 'inline-flex' : 'none';
    }

    return {
        open,
        close,
        handleOverlayClick,
        refresh,
        handleTileClick,
        toggleSelectMode,
        selectTopImages,
        clearSelection,
        downloadSelectedBatch,
        openLightbox,
        closeLightbox,
        stepLightbox,
        zoomBy,
        resetZoom
    };
})();
