const API_BASE = `http://${window.location.hostname}:${window.location.port === '3410' ? 8730 : window.location.port}`;
const TOKEN_KEY_HEADER = 'X-Token-Usage-Key';
const TOKEN_KEY_COOKIE = 'llm_agent_gz_token_keys';
const TOKEN_KEY_COOKIE_MAX_AGE = 60 * 60 * 24 * 180;
const TOKEN_KEY_HISTORY_LIMIT = 8;
const EMPTY_STATE_MESSAGE = '暂无数据';
const IDLE_PAGE_SUBTITLE = '暂无数据。输入 API Key 后可查询；以下【使用汇总】、【Token 使用量趋势】、【Token 使用分析】、【请求明细】均只基于当前拉取到的请求样本，并非账户全部请求。';

const charts = {
    combined: null,
    analysis: null,
};

const palette = {
    grid: 'rgba(255, 255, 255, 0.06)',
    tick: 'rgba(255, 255, 255, 0.4)',
    tooltipBg: '#272729',
    tooltipBorder: 'rgba(255, 255, 255, 0.12)',
    costLine: 'rgba(255, 159, 10, 0.95)',
    costLineFill: 'rgba(255, 159, 10, 0.16)',
    modelSeries: [
        'rgba(90, 200, 250, 0.82)',
        'rgba(41, 151, 255, 0.82)',
        'rgba(191, 90, 242, 0.82)',
        'rgba(232, 164, 62, 0.82)',
        'rgba(48, 209, 88, 0.82)',
        'rgba(255, 69, 58, 0.82)',
        'rgba(255, 159, 10, 0.82)',
        'rgba(94, 92, 230, 0.82)',
    ],
};

const state = {
    account: null,
    summary: null,
    records: [],
    aggregation: 'default',
    recordsPage: 1,
    recordsPageSize: 25,
    customTokenKey: '',
    cachedTokenKeys: [],
    isLoading: false,
    eventsBound: false,
};

Chart.defaults.color = palette.tick;
Chart.defaults.font.family = "-apple-system, 'SF Pro Text', 'Helvetica Neue', Helvetica, Arial, sans-serif";
Chart.defaults.scale.grid.color = palette.grid;

const tooltipStyle = {
    backgroundColor: palette.tooltipBg,
    titleColor: '#ffffff',
    bodyColor: 'rgba(255, 255, 255, 0.7)',
    borderColor: palette.tooltipBorder,
    borderWidth: 1,
    padding: 12,
    displayColors: true,
    cornerRadius: 8,
};

function getCookieValue(name) {
    const prefix = `${name}=`;
    const cookie = document.cookie
        .split('; ')
        .find(item => item.startsWith(prefix));
    return cookie ? cookie.slice(prefix.length) : '';
}

function setCookieValue(name, value, maxAge) {
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Lax`;
}

function loadCachedTokenKeys() {
    const rawValue = getCookieValue(TOKEN_KEY_COOKIE);
    if (!rawValue) {
        return [];
    }

    try {
        const parsed = JSON.parse(decodeURIComponent(rawValue));
        if (!Array.isArray(parsed)) {
            return [];
        }
        return parsed
            .map(item => typeof item === 'string' ? item.trim() : '')
            .filter(Boolean)
            .slice(0, TOKEN_KEY_HISTORY_LIMIT);
    } catch (error) {
        console.warn('Failed to parse cached token keys:', error);
        return [];
    }
}

function persistCachedTokenKeys(keys) {
    const normalizedKeys = keys
        .map(item => typeof item === 'string' ? item.trim() : '')
        .filter(Boolean)
        .slice(0, TOKEN_KEY_HISTORY_LIMIT);

    state.cachedTokenKeys = normalizedKeys;

    if (!normalizedKeys.length) {
        document.cookie = `${TOKEN_KEY_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
        return;
    }

    setCookieValue(TOKEN_KEY_COOKIE, JSON.stringify(normalizedKeys), TOKEN_KEY_COOKIE_MAX_AGE);
}

function maskTokenKey(tokenKey) {
    const value = String(tokenKey || '').trim();
    if (!value) {
        return '';
    }
    if (value.length <= 10) {
        return `${value.slice(0, 3)}***${value.slice(-2)}`;
    }
    return `${value.slice(0, 6)}***${value.slice(-4)}`;
}

function renderTokenKeyHistory(activeKey = '') {
    const container = document.getElementById('tokenKeyHistory');
    if (!container) {
        return;
    }

    container.innerHTML = '';

    if (!state.cachedTokenKeys.length) {
        return;
    }

    const selectedKey = String(activeKey || '').trim();
    const title = document.createElement('div');
    title.className = 'token-key-history-title';
    title.textContent = '已缓存 API Key';

    const list = document.createElement('div');
    list.className = 'token-key-history-list';

    state.cachedTokenKeys.forEach(tokenKey => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'token-key-history-item';
        button.textContent = maskTokenKey(tokenKey);
        button.title = '点击直接加载该 API Key';

        if (selectedKey && selectedKey === tokenKey) {
            button.classList.add('active');
        }

        button.addEventListener('click', () => {
            if (state.isLoading) {
                return;
            }
            const input = document.getElementById('tokenKeyInput');
            if (input) {
                input.value = tokenKey;
            }
            state.customTokenKey = tokenKey;
            renderTokenKeyHistory(tokenKey);
            loadTokenUsage();
        });

        list.appendChild(button);
    });

    container.append(title, list);
}

function saveTokenKeyToHistory(tokenKey) {
    const normalizedKey = String(tokenKey || '').trim();
    if (!normalizedKey) {
        return;
    }

    const nextKeys = [normalizedKey, ...state.cachedTokenKeys.filter(item => item !== normalizedKey)]
        .slice(0, TOKEN_KEY_HISTORY_LIMIT);

    persistCachedTokenKeys(nextKeys);
    renderTokenKeyHistory(normalizedKey);
}

function setStatus(kind, message) {
    const dot = document.getElementById('statusDot');
    const text = document.getElementById('statusText');
    if (kind === 'connected') {
        dot.classList.add('connected');
        text.textContent = message || '已加载';
    } else if (kind === 'connecting') {
        dot.classList.remove('connected');
        text.textContent = message || '查询中...';
    } else {
        dot.classList.remove('connected');
        text.textContent = message || EMPTY_STATE_MESSAGE;
    }
}

function formatNumber(value) {
    return Number(value || 0).toLocaleString('en-US');
}

function formatCompactNumber(value) {
    const number = Number(value || 0);
    const abs = Math.abs(number);
    if (abs >= 100000000) {
        return `${(number / 100000000).toFixed(number % 100000000 === 0 ? 0 : 2)} 亿`;
    }
    if (abs >= 10000) {
        return `${(number / 10000).toFixed(number % 10000 === 0 ? 0 : 2)} 万`;
    }
    if (abs >= 1000) {
        return `${(number / 1000).toFixed(number % 1000 === 0 ? 0 : 2)} 千`;
    }
    return formatNumber(number);
}

function clampPercentage(value) {
    return Math.max(0, Math.min(100, Number(value || 0)));
}

function calculateCosts(tokenCount) {
    const tokens = Number(tokenCount || 0);
    const usd = tokens / 500000;
    const cny = (tokens / 100000000) * 20;
    return { usd, cny };
}

function formatCurrency(value, currency) {
    const amount = Number(value || 0);
    if (currency === 'USD') {
        return `$${amount.toFixed(amount >= 100 ? 0 : 2)}`;
    }
    return `¥${amount.toFixed(amount >= 100 ? 0 : 2)}`;
}

function formatCostMeta(tokenCount) {
    const cost = calculateCosts(tokenCount);
    return `${formatCurrency(cost.usd, 'USD')} / ${formatCurrency(cost.cny, 'CNY')}`;
}

function formatCnyAxis(value) {
    return formatCurrency(value, 'CNY');
}

function resetAccount() {
    document.getElementById('tokenGrantedValue').textContent = '—';
    document.getElementById('tokenGrantedCost').textContent = '—';
    document.getElementById('tokenUsedValue').textContent = '—';
    document.getElementById('tokenUsedCost').textContent = '—';
    document.getElementById('tokenAvailableValue').textContent = '—';
    document.getElementById('tokenAvailableCost').textContent = '—';
    document.getElementById('tokenUsagePercent').textContent = '—';
    document.getElementById('tokenUsageProgressText').textContent = '—';
    document.getElementById('tokenUsageProgressFill').style.width = '0';
}

function resetSummary() {
    document.getElementById('totalQuota').textContent = '—';
    document.getElementById('quotaMeta').textContent = '—';
    document.getElementById('totalRequests').textContent = '—';
    document.getElementById('requestsMeta').textContent = '—';
    document.getElementById('promptTokens').textContent = '—';
    document.getElementById('promptMeta').textContent = '—';
    document.getElementById('completionTokens').textContent = '—';
    document.getElementById('completionMeta').textContent = '—';
    document.getElementById('dateRangeChip').textContent = '—';
    document.getElementById('modelCountChip').textContent = '—';
    document.getElementById('cacheTokensChip').textContent = '—';
    document.getElementById('bucketCountChip').textContent = '—';
}

function resetViews(message = EMPTY_STATE_MESSAGE) {
    state.account = null;
    state.summary = null;
    state.records = [];
    state.recordsPage = 1;
    resetAccount();
    resetSummary();
    document.getElementById('pageSubtitle').textContent = IDLE_PAGE_SUBTITLE;
    document.getElementById('dailyChartSubtitle').textContent = '输入 API Key 后按时间聚合展示模型 token 用量与人民币金额趋势';
    document.getElementById('dailyTokenChartContainer').innerHTML = `<div class="empty-state">${message}</div>`;
    document.getElementById('tokenAnalysisChartContainer').innerHTML = `<div class="empty-state">${message}</div>`;
    document.getElementById('tokenAnalysisDetails').innerHTML = `<div class="transfer-empty">${message}</div>`;
    document.getElementById('recordsTableWrap').innerHTML = `<div class="transfer-empty">${message}</div>`;

    if (charts.combined) {
        charts.combined.destroy();
        charts.combined = null;
    }
    if (charts.analysis) {
        charts.analysis.destroy();
        charts.analysis = null;
    }
}

function showError(message, preserveData = false) {
    document.getElementById('pageSubtitle').textContent = message;
    if (!preserveData) {
        document.getElementById('dailyTokenChartContainer').innerHTML = `<div class="empty-state">${message}</div>`;
        document.getElementById('tokenAnalysisChartContainer').innerHTML = `<div class="empty-state">${message}</div>`;
        document.getElementById('tokenAnalysisDetails').innerHTML = `<div class="transfer-empty">${message}</div>`;
        document.getElementById('recordsTableWrap').innerHTML = `<div class="transfer-empty">${message}</div>`;
    }
}

function setLoadingState(isLoading) {
    state.isLoading = isLoading;
    const input = document.getElementById('tokenKeyInput');
    const submitBtn = document.getElementById('tokenKeySubmitBtn');
    const aggregationSelect = document.getElementById('aggregationSelect');

    if (input) input.disabled = isLoading;
    if (submitBtn) {
        submitBtn.disabled = isLoading;
        submitBtn.textContent = isLoading ? '查询中...' : '查询';
    }
    if (aggregationSelect) aggregationSelect.disabled = isLoading;
}

function updateAccount(account) {
    const usagePercent = clampPercentage(account.usage_percent);

    document.getElementById('tokenAccountBadge').textContent = account.unlimited_quota ? '无限额' : '额度型';
    document.getElementById('tokenGrantedValue').textContent = formatCompactNumber(account.total_granted);
    document.getElementById('tokenGrantedCost').textContent = formatCostMeta(account.total_granted);
    document.getElementById('tokenUsedValue').textContent = formatCompactNumber(account.total_used);
    document.getElementById('tokenUsedCost').textContent = formatCostMeta(account.total_used);
    document.getElementById('tokenAvailableValue').textContent = formatCompactNumber(account.total_available);
    document.getElementById('tokenAvailableCost').textContent = formatCostMeta(account.total_available);
    document.getElementById('tokenUsagePercent').textContent = `${usagePercent.toFixed(2)}%`;
    document.getElementById('tokenUsageProgressText').textContent = `${usagePercent.toFixed(2)}%`;
    document.getElementById('tokenUsageProgressFill').style.width = `${usagePercent}%`;
}

function updateSummary(summary) {
    document.getElementById('totalQuota').textContent = formatCompactNumber(summary.total_quota);
    document.getElementById('quotaMeta').textContent = `总 tokens：${formatCompactNumber(summary.total_tokens)} · ${formatCostMeta(summary.total_quota)}`;
    document.getElementById('totalRequests').textContent = formatCompactNumber(summary.total_requests);
    document.getElementById('requestsMeta').textContent = `最近更新：${summary.last_updated || '—'}`;
    document.getElementById('promptTokens').textContent = formatCompactNumber(summary.total_prompt_tokens);
    document.getElementById('promptMeta').textContent = `Cache：${formatCompactNumber(summary.total_cache_tokens)}`;
    document.getElementById('completionTokens').textContent = formatCompactNumber(summary.total_completion_tokens);
    document.getElementById('completionMeta').textContent = `模型数：${formatCompactNumber(summary.unique_models)}`;

    const rangeText = summary.date_range && summary.date_range.start && summary.date_range.end
        ? `${summary.date_range.start} → ${summary.date_range.end}`
        : '—';
    document.getElementById('dateRangeChip').textContent = rangeText;
    document.getElementById('modelCountChip').textContent = formatCompactNumber(summary.unique_models);
    document.getElementById('cacheTokensChip').textContent = formatCompactNumber(summary.total_cache_tokens);
    document.getElementById('pageSubtitle').textContent = `以下【使用汇总】、【Token 使用量趋势】、【Token 使用分析】、【请求明细】均基于当前拉取的 ${formatCompactNumber(summary.total_requests)} 次请求（非全部请求），覆盖 ${formatCompactNumber(summary.unique_models)} 个模型。`;
}

function renderChart(containerId, chartRef, chartConfig) {
    const container = document.getElementById(containerId);
    container.innerHTML = '';
    const canvas = document.createElement('canvas');
    container.appendChild(canvas);

    if (charts[chartRef]) {
        charts[chartRef].destroy();
    }

    charts[chartRef] = new Chart(canvas, chartConfig);
}

function getWeekStart(date) {
    const d = new Date(date);
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + diff);
    return d;
}

function pad(n) {
    return String(n).padStart(2, '0');
}

function formatBucketLabel(date, aggregation) {
    const year = date.getFullYear();
    const month = pad(date.getMonth() + 1);
    const day = pad(date.getDate());
    const hour = pad(date.getHours());

    switch (aggregation) {
        case '1h':
            return `${month}-${day} ${hour}:00`;
        case '4h':
        case '6h':
            return `${month}-${day} ${hour}:00`;
        case 'day':
        case 'default':
            return `${year}-${month}-${day}`;
        case 'week': {
            const start = getWeekStart(date);
            const end = new Date(start);
            end.setDate(start.getDate() + 6);
            return `${start.getMonth() + 1}/${start.getDate()} - ${end.getMonth() + 1}/${end.getDate()}`;
        }
        case 'month':
            return `${year}-${month}`;
        default:
            return `${year}-${month}-${day}`;
    }
}

function getBucketStart(date, aggregation) {
    const d = new Date(date);
    d.setMilliseconds(0);
    d.setSeconds(0);

    switch (aggregation) {
        case '1h':
            d.setMinutes(0);
            return d;
        case '4h':
            d.setMinutes(0);
            d.setHours(Math.floor(d.getHours() / 4) * 4);
            return d;
        case '6h':
            d.setMinutes(0);
            d.setHours(Math.floor(d.getHours() / 6) * 6);
            return d;
        case 'day':
        case 'default':
            d.setHours(0, 0, 0, 0);
            return d;
        case 'week':
            return getWeekStart(d);
        case 'month':
            d.setHours(0, 0, 0, 0);
            d.setDate(1);
            return d;
        default:
            d.setHours(0, 0, 0, 0);
            return d;
    }
}

function aggregateRecords(records, aggregation) {
    const groups = new Map();

    records.forEach(record => {
        const date = new Date(record.created_at_ms || record.created_at * 1000);
        const bucketStart = getBucketStart(date, aggregation);
        const bucketKey = bucketStart.toISOString();

        if (!groups.has(bucketKey)) {
            groups.set(bucketKey, {
                bucketStart,
                label: formatBucketLabel(bucketStart, aggregation),
                quota: 0,
                prompt_tokens: 0,
                completion_tokens: 0,
                total_tokens: 0,
                models: {},
                requests: 0,
            });
        }

        const group = groups.get(bucketKey);
        group.quota += record.quota || 0;
        group.prompt_tokens += record.prompt_tokens || 0;
        group.completion_tokens += record.completion_tokens || 0;
        group.total_tokens += record.total_tokens || 0;
        group.requests += 1;

        const modelName = record.model_name || 'Unknown';
        group.models[modelName] = (group.models[modelName] || 0) + (record.total_tokens || 0);
    });

    return Array.from(groups.values())
        .sort((a, b) => a.bucketStart - b.bucketStart)
        .map(bucket => {
            const cost = calculateCosts(bucket.quota);
            return {
                ...bucket,
                cost_usd: cost.usd,
                cost_cny: cost.cny,
            };
        });
}

function buildModelAnalysis(records) {
    const groups = new Map();

    records.forEach(record => {
        const modelName = record.model_name || 'Unknown';
        if (!groups.has(modelName)) {
            groups.set(modelName, {
                model_name: modelName,
                total_tokens: 0,
                quota: 0,
                requests: 0,
            });
        }

        const group = groups.get(modelName);
        group.total_tokens += record.total_tokens || 0;
        group.quota += record.quota || 0;
        group.requests += 1;
    });

    const totalTokens = records.reduce((sum, record) => sum + (record.total_tokens || 0), 0);
    return Array.from(groups.values())
        .map(item => {
            const cost = calculateCosts(item.quota);
            return {
                ...item,
                percent: totalTokens > 0 ? Number(((item.total_tokens / totalTokens) * 100).toFixed(2)) : 0,
                cost_usd: cost.usd,
                cost_cny: cost.cny,
            };
        })
        .sort((a, b) => b.total_tokens - a.total_tokens);
}

function updateAggregationMeta(buckets) {
    document.getElementById('bucketCountChip').textContent = formatCompactNumber(buckets.length);

    const aggregationLabelMap = {
        default: '默认（日）',
        '1h': '1 小时',
        '4h': '4 小时',
        '6h': '6 小时',
        day: '1 天',
        week: '1 周',
        month: '1 月',
    };

    const label = aggregationLabelMap[state.aggregation] || '默认（日）';
    document.getElementById('dailyChartSubtitle').textContent = `X 轴按 ${label} 聚合，左轴为 token 用量堆叠柱，右轴为人民币金额。`;
}

function renderCombinedChart(buckets) {
    const container = document.getElementById('dailyTokenChartContainer');
    if (!buckets || buckets.length === 0) {
        container.innerHTML = '<div class="empty-state">暂无聚合后的 token 数据</div>';
        return;
    }

    const modelNames = Array.from(new Set(buckets.flatMap(bucket => Object.keys(bucket.models))));
    const modelDatasets = modelNames.map((modelName, index) => ({
        type: 'bar',
        label: modelName,
        yAxisID: 'yTokens',
        data: buckets.map(bucket => bucket.models[modelName] || 0),
        backgroundColor: palette.modelSeries[index % palette.modelSeries.length],
        borderRadius: 0,
        stack: 'models',
    }));

    const costDataset = {
        type: 'line',
        label: '人民币金额',
        yAxisID: 'yCost',
        data: buckets.map(bucket => Number(bucket.cost_cny.toFixed(4))),
        borderColor: palette.costLine,
        backgroundColor: palette.costLineFill,
        borderWidth: 2,
        tension: 0.28,
        pointRadius: 2,
        pointHoverRadius: 4,
        fill: false,
    };

    renderChart('dailyTokenChartContainer', 'combined', {
        type: 'bar',
        data: {
            labels: buckets.map(item => item.label),
            datasets: [...modelDatasets, costDataset],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false,
            },
            plugins: {
                legend: {
                    position: 'top',
                    align: 'right',
                    labels: { usePointStyle: true, pointStyle: 'circle', padding: 14, font: { size: 12 } },
                },
                tooltip: {
                    ...tooltipStyle,
                    callbacks: {
                        title: items => items[0]?.label || '',
                        label: context => {
                            const bucket = buckets[context.dataIndex];
                            if (context.dataset.yAxisID === 'yCost') {
                                return `金额: ${formatCurrency(bucket.cost_usd, 'USD')} / ${formatCurrency(bucket.cost_cny, 'CNY')}`;
                            }

                            const modelName = context.dataset.label;
                            const modelTokens = bucket.models[modelName] || 0;
                            const percentage = bucket.total_tokens ? ((modelTokens / bucket.total_tokens) * 100).toFixed(2) : '0.00';
                            return `${modelName}: ${formatCompactNumber(modelTokens)} tokens (${percentage}%)`;
                        },
                        footer: items => {
                            const bucket = buckets[items[0]?.dataIndex || 0];
                            return [
                                `总 tokens: ${formatCompactNumber(bucket.total_tokens)}`,
                                `Quota: ${formatCompactNumber(bucket.quota)}`,
                                `金额: ${formatCurrency(bucket.cost_usd, 'USD')} / ${formatCurrency(bucket.cost_cny, 'CNY')}`,
                                `请求数: ${formatCompactNumber(bucket.requests)}`,
                            ];
                        },
                    },
                },
            },
            scales: {
                x: {
                    stacked: true,
                    grid: { display: false },
                },
                yTokens: {
                    stacked: true,
                    position: 'left',
                    beginAtZero: true,
                    ticks: {
                        callback: value => formatCompactNumber(value),
                    },
                    title: {
                        display: true,
                        text: 'Token 用量',
                    },
                },
                yCost: {
                    beginAtZero: true,
                    position: 'right',
                    grid: { drawOnChartArea: false },
                    ticks: {
                        callback: value => formatCnyAxis(value),
                    },
                    title: {
                        display: true,
                        text: '金额（人民币）',
                    },
                },
            },
        },
    });
}

function renderAnalysisChart(records) {
    const container = document.getElementById('tokenAnalysisChartContainer');
    const details = document.getElementById('tokenAnalysisDetails');
    if (!records || records.length === 0) {
        container.innerHTML = '<div class="empty-state">暂无模型分析数据</div>';
        details.innerHTML = '<div class="transfer-empty">暂无模型分析数据</div>';
        return;
    }

    const analysis = buildModelAnalysis(records);
    renderChart('tokenAnalysisChartContainer', 'analysis', {
        type: 'doughnut',
        data: {
            labels: analysis.map(item => item.model_name),
            datasets: [{
                data: analysis.map(item => item.total_tokens),
                backgroundColor: analysis.map((_, index) => palette.modelSeries[index % palette.modelSeries.length]),
                borderWidth: 0,
            }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    ...tooltipStyle,
                    callbacks: {
                        label: context => {
                            const row = analysis[context.dataIndex];
                            return [
                                `${row.model_name}: ${row.percent}%`,
                                `Token: ${formatCompactNumber(row.total_tokens)}`,
                                `金额: ${formatCurrency(row.cost_usd, 'USD')} / ${formatCurrency(row.cost_cny, 'CNY')}`,
                                `请求数: ${formatCompactNumber(row.requests)}`,
                            ];
                        },
                    },
                },
            },
            cutout: '0%',
        },
    });

    details.innerHTML = analysis.map((item, index) => `
        <div class="token-analysis-row">
            <div class="token-analysis-model">
                <span class="token-analysis-dot" style="background:${palette.modelSeries[index % palette.modelSeries.length]}"></span>
                <span>${item.model_name}</span>
            </div>
            <div class="token-analysis-metrics">
                <div>${item.percent}% · ${formatCompactNumber(item.total_tokens)} tokens</div>
                <div>${formatCurrency(item.cost_usd, 'USD')} / ${formatCurrency(item.cost_cny, 'CNY')} · ${formatCompactNumber(item.requests)} 次</div>
            </div>
        </div>
    `).join('');
}

function getVisiblePageNumbers(totalPages, currentPage) {
    const pages = new Set([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
    return Array.from(pages)
        .filter(page => page >= 1 && page <= totalPages)
        .sort((a, b) => a - b);
}

function renderRecords(records) {
    const wrap = document.getElementById('recordsTableWrap');
    if (!records || records.length === 0) {
        wrap.innerHTML = '<div class="transfer-empty">暂无请求明细</div>';
        return;
    }

    const pageSize = state.recordsPageSize;
    const totalPages = Math.max(1, Math.ceil(records.length / pageSize));
    const currentPage = Math.min(state.recordsPage, totalPages);
    state.recordsPage = currentPage;

    const startIndex = (currentPage - 1) * pageSize;
    const pageRecords = records.slice(startIndex, startIndex + pageSize);
    const rows = pageRecords.map(record => `
        <tr>
            <td>${record.created_at_text || '—'}</td>
            <td><span class="token-model-pill">${record.model_name || 'Unknown'}</span></td>
            <td class="amount">${formatNumber(record.quota)}</td>
            <td class="amount">${formatNumber(record.prompt_tokens)}</td>
            <td class="amount">${formatNumber(record.completion_tokens)}</td>
            <td class="amount">${formatNumber(record.total_tokens)}</td>
            <td class="amount">${formatNumber(record.use_time)}</td>
            <td class="token-request-id" title="${record.request_id || ''}">${record.request_id || '—'}</td>
        </tr>
    `).join('');

    const visiblePages = getVisiblePageNumbers(totalPages, currentPage);
    const pageButtons = [];
    visiblePages.forEach((page, index) => {
        const previous = visiblePages[index - 1];
        if (previous && page - previous > 1) {
            pageButtons.push('<span class="page-ellipsis">…</span>');
        }
        pageButtons.push(`
            <button class="page-btn ${page === currentPage ? 'active' : ''}" data-page="${page}">${page}</button>
        `);
    });

    wrap.innerHTML = `
        <table class="transfer-table">
            <thead>
                <tr>
                    <th>时间</th>
                    <th>模型</th>
                    <th class="amount">Quota</th>
                    <th class="amount">Prompt</th>
                    <th class="amount">Completion</th>
                    <th class="amount">Total</th>
                    <th class="amount">耗时(s)</th>
                    <th>Request ID</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
        <div class="transfer-pagination">
            <div class="transfer-pagination-info">第 ${currentPage} / ${totalPages} 页，共 ${formatCompactNumber(records.length)} 条</div>
            <div class="transfer-pagination-btns">
                <button class="page-btn" data-page="${currentPage - 1}" ${currentPage <= 1 ? 'disabled' : ''}>上一页</button>
                ${pageButtons.join('')}
                <button class="page-btn" data-page="${currentPage + 1}" ${currentPage >= totalPages ? 'disabled' : ''}>下一页</button>
            </div>
        </div>
    `;

    wrap.querySelectorAll('[data-page]').forEach(button => {
        button.addEventListener('click', () => {
            const nextPage = Number(button.dataset.page || currentPage);
            if (Number.isNaN(nextPage) || nextPage < 1 || nextPage > totalPages || nextPage === state.recordsPage) {
                return;
            }
            state.recordsPage = nextPage;
            renderRecords(state.records);
        });
    });
}

function updateCharts() {
    const buckets = aggregateRecords(state.records, state.aggregation);
    updateAggregationMeta(buckets);
    renderCombinedChart(buckets);
    renderAnalysisChart(state.records);
}

function buildRequestHeaders() {
    return {
        [TOKEN_KEY_HEADER]: state.customTokenKey,
    };
}

async function fetchJson(path) {
    const response = await fetch(`${API_BASE}${path}`, {
        headers: buildRequestHeaders(),
    });

    let payload = null;
    try {
        payload = await response.json();
    } catch (error) {
        payload = null;
    }

    if (!response.ok) {
        throw new Error(payload?.error || `请求失败（${response.status}）`);
    }

    return payload;
}

async function loadTokenUsage() {
    setLoadingState(true);
    setStatus('connecting', '正在查询 API Key...');

    try {
        const [account, summary, recordsPayload] = await Promise.all([
            fetchJson('/api/token-usage/account'),
            fetchJson('/api/token-usage/summary'),
            fetchJson('/api/token-usage/records'),
        ]);

        state.account = account;
        state.summary = summary;
        state.records = recordsPayload.records || [];
        state.recordsPage = 1;

        updateAccount(account);
        updateSummary(summary);
        updateCharts();
        renderRecords(state.records);
        setStatus('connected', '已加载 API Key 数据');
        saveTokenKeyToHistory(state.customTokenKey);
    } catch (error) {
        console.error('Failed to load token usage data:', error);
        setStatus('error', error.message || '加载失败');
        showError(error.message || 'Token usage 数据加载失败', Boolean(state.summary || state.records.length));
    } finally {
        setLoadingState(false);
    }
}

function handleCustomKeySearch() {
    if (state.isLoading) return;

    const input = document.getElementById('tokenKeyInput');
    const tokenKey = input.value.trim();
    if (!tokenKey) {
        state.customTokenKey = '';
        setStatus('error', '请输入 API Key');
        resetViews(EMPTY_STATE_MESSAGE);
        renderTokenKeyHistory();
        return;
    }

    state.customTokenKey = tokenKey;
    renderTokenKeyHistory(tokenKey);
    loadTokenUsage();
}

function bindEvents() {
    if (state.eventsBound) return;

    document.getElementById('aggregationSelect').addEventListener('change', event => {
        state.aggregation = event.target.value;
        if (state.records.length) {
            updateCharts();
        }
    });

    document.getElementById('tokenKeySubmitBtn').addEventListener('click', handleCustomKeySearch);
    document.getElementById('tokenKeyInput').addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            handleCustomKeySearch();
        }
    });

    state.eventsBound = true;
}

document.addEventListener('DOMContentLoaded', () => {
    state.cachedTokenKeys = loadCachedTokenKeys();
    bindEvents();
    resetViews();
    renderTokenKeyHistory();
    setStatus('idle', EMPTY_STATE_MESSAGE);
});
