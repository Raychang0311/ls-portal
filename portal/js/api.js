/**
 * L>S Portal — 共用 API 調度器、GAS Endpoints 與資料快取中心
 */
window.PortalApi = (function() {
    // =========================================================================
    // 後端 GAS Web App URLs 與 入口網站專屬 LIFF ID
    // =========================================================================
    // 請將 PORTAL_LIFF_ID 替換為您在 LINE Developers Console 新建指向入口網站根目錄的 LIFF ID
    const PORTAL_LIFF_ID = '2005700153-iA5K75WX';

    const GAS_ENDPOINTS = {
        group: 'https://script.google.com/macros/s/AKfycbx_fYHcCd2WlOVLaoJiVCYrpuTKGCuIs1XWiwzdl2-7S6f4CjCvsc7j-iNL_EDxHJ15pQ/exec',
        form: 'https://script.google.com/macros/s/AKfycbxc4sTgwkLouzW0c23TnDx4-gbCNndZJGtNlhi5gLs1juqhrsfbHXMW4dyN4xXLJsIJ/exec',
        members: 'https://script.google.com/macros/s/AKfycbz5UDfg2VEedk7aBbjCfXHzKmFgl7I_yr1xMeAzXm8a55AIKoonbnUL4Ntiyp2EKQ735g/exec',
        groupHistory: 'https://script.google.com/macros/s/AKfycbxRSuUycyClSV6dw0HQ04PFue35by1DCiS4BW8eN1zNtrUjnNXu_WmOr8ltTzddreA4/exec',
        leftHistory: 'https://script.google.com/macros/s/AKfycbxatzMl-MdNsdWUH9iL8V5OWDt3YDQ5wjsC_gXH4kID0j0EULD-wSK5S-uwuqvbLsnvEw/exec'
    };

    const Store = {
        groups: [],
        groupsLoaded: false,
        members: [],
        membersLoaded: false,
        isAdmin: false,
        titleConfig: null,
        groupHistory: [],
        groupHistoryLoaded: false,
        leftHistory: [],
        leftHistoryLoaded: false,
        currentUserId: null,
        currentDisplayName: null,
        currentUserPic: ''
    };

    function extractQueryParam(param) {
        const urlParams = new URLSearchParams(window.location.search);
        const direct = urlParams.get(param);
        if (direct) return direct;

        const stateStr = urlParams.get('liff.state');
        if (stateStr) {
            try {
                let normalizedState = stateStr;
                if (!normalizedState.includes('=') && normalizedState.includes('%3D')) {
                    normalizedState = decodeURIComponent(normalizedState);
                }
                const hashCut = normalizedState.indexOf('#');
                if (hashCut !== -1) normalizedState = normalizedState.slice(0, hashCut);
                const qIdx = normalizedState.indexOf('?');
                const queryPart = qIdx !== -1 ? normalizedState.slice(qIdx + 1) : normalizedState.replace(/^[/?]+/, '');
                if (queryPart) {
                    const sParams = new URLSearchParams(queryPart);
                    const sVal = sParams.get(param);
                    if (sVal) return sVal;
                }
            } catch (e) {}
        }

        if (window.location.hash) {
            try {
                const hashStr = window.location.hash.substring(1);
                const idx = hashStr.indexOf('?');
                if (idx !== -1) {
                    const hParams = new URLSearchParams(hashStr.substring(idx));
                    const hVal = hParams.get(param);
                    if (hVal) return hVal;
                }
            } catch (e) {}
        }
        return '';
    }

    function callGasApi(serviceName, action, params, onSuccess, onFailure, options) {
        const baseUrl = GAS_ENDPOINTS[serviceName];
        if (!baseUrl || baseUrl.includes('YOUR_GAS_DEPLOYMENT_ID')) {
            if (onFailure) onFailure('尚未設定 ' + serviceName + ' 的 GAS_API_URL');
            return;
        }

        const opts = options || {};
        const payload = Object.assign({}, params || {}, {
            action: action,
            _t: Date.now()
        });

        const buildGetQuery = () => {
            const q = {};
            Object.keys(payload).forEach(k => {
                if (payload[k] !== undefined && payload[k] !== null) {
                    q[k] = (typeof payload[k] === 'object') ? JSON.stringify(payload[k]) : String(payload[k]);
                }
            });
            return new URLSearchParams(q).toString();
        };

        if (opts.preferGet) {
            fetch(baseUrl + '?' + buildGetQuery(), { method: 'GET', cache: 'no-store' })
                .then(res => {
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    return res.json();
                })
                .then(onSuccess)
                .catch(err => {
                    if (onFailure) onFailure(err && err.message ? err.message : String(err));
                });
            return;
        }

        // 先使用 text/plain POST 避開瀏覽器 CORS preflight，失敗且為唯讀請求時降級 GET
        fetch(baseUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(payload),
            cache: 'no-store'
        })
            .then(res => {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
            })
            .then(onSuccess)
            .catch(postErr => {
                if (opts.noGetFallback) {
                    if (onFailure) onFailure(postErr && postErr.message ? postErr.message : String(postErr));
                    return;
                }
                fetch(baseUrl + '?' + buildGetQuery(), { method: 'GET', cache: 'no-store' })
                    .then(res => {
                        if (!res.ok) throw new Error('HTTP ' + res.status);
                        return res.json();
                    })
                    .then(onSuccess)
                    .catch(err => {
                        if (onFailure) onFailure(err && err.message ? err.message : String(err));
                    });
            });
    }

    function escapeHtml(text) {
        if (text === null || text === undefined) return '';
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escapeHtmlAttr(text) {
        if (!text) return '';
        return String(text)
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'")
            .replace(/"/g, '&quot;');
    }

    function escapeRegExp(str) {
        return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function replaceLinks(text) {
        if (!text) return '';
        return String(text).replace(/(https?:\/\/[^\s"<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" onclick="PortalApi.openExternalUrl(event, this.href)">$1</a>');
    }

    function openExternalUrl(event, url) {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        if (!url || !/^https?:\/\//i.test(url)) return;

        if (window.liff && typeof liff.isInClient === 'function' && liff.isInClient()) {
            try {
                liff.openWindow({ url: url, external: true });
                return;
            } catch (e) {}
        }

        let targetUrl = url;
        if (/Line\//i.test(navigator.userAgent) && !/[?&]openExternalBrowser=1/i.test(targetUrl)) {
            targetUrl += (targetUrl.includes('?') ? '&' : '?') + 'openExternalBrowser=1';
        }
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }

    function findMemberById(userId) {
        if (!userId || !Array.isArray(Store.members)) return null;
        const target = String(userId).trim().toLowerCase();
        return Store.members.find(m => m && m.id && String(m.id).trim().toLowerCase() === target) || null;
    }

    function formatSmartDateRange(startStr, endStr, fallbackStr) {
        const s = String(startStr || '').trim();
        const e = String(endStr || '').trim();
        if (s && e) {
            const sp = s.split(/\s+/);
            const ep = e.split(/\s+/);
            const sDate = sp[0] || '';
            const sTime = sp[1] || '';
            const eDate = ep[0] || '';
            const eTime = ep[1] || '';
            if (sDate && eDate && sDate === eDate) {
                return sTime && eTime ? `${sDate} ${sTime} ~ ${eTime}` : `${s} ~ ${e}`;
            }
            const sYear = sDate.slice(0, 4);
            const eYear = eDate.slice(0, 4);
            if (/^\d{4}$/.test(sYear) && sYear === eYear && eDate.length > 5) {
                return `${s} ~ ${eDate.slice(5)}${eTime ? ' ' + eTime : ''}`;
            }
            return `${s} ~ ${e}`;
        }
        if (s) return s;
        if (e) return e;
        return String(fallbackStr || '').trim() || '時間未定';
    }

    function updateNavSummary() {
        const el = document.getElementById('navLiveSummary');
        if (!el) return;
        const gCount = Store.groupsLoaded ? Store.groups.length : null;
        const mCount = Store.membersLoaded ? Store.members.length : null;
        const parts = [];
        if (gCount !== null) parts.push(`${gCount} 檔揪團`);
        if (mCount !== null) parts.push(`${mCount} 位群友`);
        el.textContent = parts.length > 0 ? parts.join(' · ') : '社群入口網站';
    }

    /** 依懸浮液態玻璃頂欄實際高度同步詳情內容上內距，避免手機版換行時遮住標題 */
    function syncDetailDrawerOffset(panelOrId) {
        const panel = typeof panelOrId === 'string' ? document.getElementById(panelOrId) : panelOrId;
        if (!panel) return;
        const header = panel.querySelector('.drawer-header');
        const body = panel.querySelector('.drawer-body');
        if (!header || !body) return;
        const apply = () => {
            const h = header.offsetHeight;
            if (!h) return;
            const topOffset = Math.max(88, header.offsetTop + h + 18);
            const val = topOffset + 'px';
            body.style.paddingTop = val;
            body.style.scrollPaddingTop = val;
        };
        apply();
        requestAnimationFrame(apply);
    }

    const GROUP_REGION_META = {
        '北部': { cls: 'is-north', bg: '#dbeafe', color: '#1d4ed8' },
        '中部': { cls: 'is-central', bg: '#ecfccb', color: '#3f6212' },
        '南部': { cls: 'is-south', bg: '#ffedd5', color: '#c2410c' },
        '東部': { cls: 'is-east', bg: '#cffafe', color: '#0e7490' },
        '離島': { cls: 'is-island', bg: '#f3e8ff', color: '#7e22ce' },
        '國外': { cls: 'is-overseas', bg: '#fce7f3', color: '#be185d' }
    };

    /**
     * 依據地點資訊 (locObj: { name, address } 或字串) 判定所屬區域：
     * 北部（基北北桃竹宜）、中部（苗中彰投雲）、南部（嘉南高屏）、東部（花東）、離島（澎金馬及琉球/綠島/蘭嶼）、國外；無地點回傳 ''
     */
    function detectGroupRegion(locObj, countryCode) {
        if (!locObj) return '';
        const address = (typeof locObj === 'object' ? String(locObj.address || '') : String(locObj)).trim();
        const name = (typeof locObj === 'object' ? String(locObj.name || '') : '').trim();
        if (!address && !name) return '';

        const cleanCountry = String(countryCode || '').trim().toUpperCase();
        if (cleanCountry && cleanCountry !== 'TW') {
            return '國外';
        }

        const mapTwCityToRegion = (cityToken, fullText) => {
            const c = String(cityToken || '').replace(/臺/g, '台').replace(/县/g, '縣').replace(/门/g, '門').replace(/连/g, '連').replace(/兰/g, '蘭').replace(/义/g, '義').replace(/东/g, '東').replace(/莲/g, '蓮');
            if (/澎湖|金門|連江|馬祖/.test(c)) return '離島';
            if (/屏東/.test(c)) {
                if (/琉球[鄉乡]|小琉球/i.test(fullText)) return '離島';
                return '南部';
            }
            if (/台東/.test(c)) {
                if (/綠島|绿岛|蘭嶼|兰屿/i.test(fullText)) return '離島';
                return '東部';
            }
            if (/基隆|台北|新北|桃園|新竹|宜蘭/.test(c)) return '北部';
            if (/苗栗|台中|彰化|南投|雲林/.test(c)) return '中部';
            if (/嘉義|台南|高雄/.test(c)) return '南部';
            if (/花蓮/.test(c)) return '東部';
            return '';
        };

        const matchEnglishTwRegion = (text) => {
            if (/\b(?:Penghu|Kinmen|Lienchiang|Matsu|Xiaoliuqiu|Liuqiu|Ludao|Green\s+Island|Lanyu|Orchid\s+Island)\b/i.test(text)) return '離島';
            if (/\b(?:Keelung|New\s+Taipei|Taipei|Taoyuan|Hsinchu|Yilan|Ilan)\b/i.test(text)) return '北部';
            if (/\b(?:Miaoli|Taichung|Changhua|Nantou|Yunlin)\b/i.test(text)) return '中部';
            if (/\b(?:Chiayi|Tainan|Kaohsiung|Pingtung)\b/i.test(text)) return '南部';
            if (/\b(?:Hualien|Taitung)\b/i.test(text)) return '東部';
            return '';
        };

        const twAdminCityPattern = '([台臺]北[市縣]?|新北市|基隆市|桃園[市縣]|新竹[市縣]|宜蘭[縣县]|宜兰[縣县]|苗栗[縣县]|[台臺]中[市縣]|彰化[縣县]|南投[縣县]|雲林[縣县]|云林[縣县]|嘉義[市縣]|嘉义[市縣]|[台臺]南[市縣]|高雄[市縣]|屏東[縣县]|屏东[縣县]|花蓮[縣县]|花莲[縣县]|[台臺][東东][縣县]|澎湖[縣县]|金[門门][縣县]|[連连]江[縣县])';
        const combinedText = address + ' ' + name;

        if (address) {
            const prefixRegex = new RegExp('^(?:\\d{3,6}[\\s,，]*)?(?:(?:[台臺][灣彎]|Taiwan)[\\s,，]*)?' + twAdminCityPattern, 'i');
            const prefixMatch = address.match(prefixRegex);
            if (prefixMatch) {
                const region = mapTwCityToRegion(prefixMatch[1], combinedText);
                if (region) return region;
            }

            const strictCityRegex = new RegExp(twAdminCityPattern);
            const strictMatch = address.match(strictCityRegex);
            if (strictMatch) {
                const region = mapTwCityToRegion(strictMatch[1], combinedText);
                if (region) return region;
            }

            if (/(?:琉球[鄉乡]|小琉球|綠島[鄉乡]|绿岛[鄉乡]|蘭嶼[鄉乡]|兰屿[鄉乡]|馬祖)/.test(address)) {
                return '離島';
            }

            const enAddrRegion = matchEnglishTwRegion(address);
            if (enAddrRegion) return enAddrRegion;

            if (!/(?:[台臺][灣彎]|Taiwan)/i.test(address)) {
                return '國外';
            }
        }

        if (name) {
            const nameStrictMatch = name.match(new RegExp(twAdminCityPattern));
            if (nameStrictMatch) {
                const region = mapTwCityToRegion(nameStrictMatch[1], combinedText);
                if (region) return region;
            }
            if (/(?:澎湖|金門|金门|連江|连江|馬祖|小琉球|琉球[鄉乡]|綠島|绿岛|蘭嶼|兰屿)(?![街路巷弄段道])/.test(name)) return '離島';
            if (/(?:基隆|[台臺]北|新北|桃園|新竹|宜蘭|宜兰)(?![街路巷弄段道])/.test(name)) return '北部';
            if (/(?:苗栗|[台臺]中|彰化|南投|雲林|云林)(?![街路巷弄段道])/.test(name)) return '中部';
            if (/(?:嘉義|嘉义|[台臺]南|高雄|屏東|屏东)(?![街路巷弄段道])/.test(name)) return '南部';
            if (/(?:花蓮|花莲|[台臺][東东])(?![街路巷弄段道])/.test(name)) return '東部';

            const enNameRegion = matchEnglishTwRegion(name);
            if (enNameRegion) return enNameRegion;
        }

        if (/^(?:[台臺][灣彎]|Taiwan)$/i.test(address || name)) {
            return '';
        }
        return '國外';
    }

    function resolveGroupRegion(item) {
        if (!item || typeof item !== 'object') return '';
        const saved = String(item.region || '').trim();
        if (saved) return saved;
        const name = String(item.locationName || '').trim();
        const address = String(item.locationAddress || '').trim();
        if (!name && !address) return '';
        return detectGroupRegion({ name, address });
    }

    function getRegionBadgeClass(region) {
        const meta = GROUP_REGION_META[String(region || '').trim()];
        return meta ? meta.cls : '';
    }

    function renderRegionBadgeHtml(region, extraClass) {
        const clean = String(region || '').trim();
        if (!clean) return '';
        const cls = ['region-badge', getRegionBadgeClass(clean), extraClass || ''].filter(Boolean).join(' ');
        return `<span class="${cls}">${escapeHtml(clean)}</span>`;
    }

    function applyRegionBadgeEl(el, region, extraClass) {
        if (!el) return;
        const clean = String(region || '').trim();
        if (!clean) {
            el.textContent = '';
            el.className = ['region-badge', extraClass || ''].filter(Boolean).join(' ');
            el.style.display = 'none';
            return;
        }
        el.textContent = clean;
        el.className = ['region-badge', getRegionBadgeClass(clean), extraClass || ''].filter(Boolean).join(' ');
        el.style.display = 'inline-flex';
    }

    return {
        PORTAL_LIFF_ID,
        GAS_ENDPOINTS,
        Store,
        GROUP_REGION_META,
        extractQueryParam,
        callGasApi,
        escapeHtml,
        escapeHtmlAttr,
        escapeRegExp,
        replaceLinks,
        openExternalUrl,
        findMemberById,
        formatSmartDateRange,
        updateNavSummary,
        syncDetailDrawerOffset,
        detectGroupRegion,
        resolveGroupRegion,
        renderRegionBadgeHtml,
        applyRegionBadgeEl
    };
})();
