// Theme-aware ApexCharts settings shared by the dashboards.
// ApexCharts writes colours into SVG attributes, which cannot read CSS
// variables, so the token values are mirrored here for each theme.

// Approved palette (docs/VASANTHA_APPROVED_COLOR_PALETTE.md): brand blue, sky, slate, light brand, teal.
const LIGHT = {
    series: ['#2C59A0', '#0284C7', '#64748B', '#7C9CCF', '#0F766E'],
    text: '#64748B',
    strong: '#0F172A',
    grid: '#E2E8F0',
    track: '#EEF2F6',
    positive: '#047857',
    negative: '#B91C1C',
};

const DARK = {
    series: ['#7FA6E6', '#38BDF8', '#94A3B8', '#5B82C2', '#2DD4BF'],
    text: '#94A3B8',
    strong: '#E2E8F0',
    grid: '#2A3650',
    track: '#212D42',
    positive: '#34D399',
    negative: '#F87171',
};

// Project status colours follow the semantic status tokens, so a chart bar and its badge agree.
const STATUS_LIGHT = { planning: '#64748B', ongoing: '#2C59A0', 'on hold': '#B45309', completed: '#047857', cancelled: '#B91C1C' };
const STATUS_DARK = { planning: '#94A3B8', ongoing: '#7FA6E6', 'on hold': '#FBBF24', completed: '#34D399', cancelled: '#F87171' };
export const statusChartColor = (isDarkMode, status, fallback) => (isDarkMode ? STATUS_DARK : STATUS_LIGHT)[String(status).toLowerCase().replace(/_/g, ' ')] ?? fallback;
// Text drawn on top of a bar: white on the light theme's dark bars, near-black on the dark theme's light bars.
export const onBarText = (isDarkMode) => (isDarkMode ? '#0B1120' : '#FFFFFF');

export const getChartTokens = (isDarkMode) => (isDarkMode ? DARK : LIGHT);

export const baseChartOptions = (isDarkMode) => {
    const t = getChartTokens(isDarkMode);
    return {
        chart: {
            background: 'transparent',
            fontFamily: '"DM Sans", sans-serif',
            foreColor: t.text,
            toolbar: { show: false },
            zoom: { enabled: false },
            parentHeightOffset: 0,
            redrawOnParentResize: true,
            animations: { enabled: false },
        },
        theme: { mode: isDarkMode ? 'dark' : 'light' },
        dataLabels: { enabled: false },
        legend: { show: false },
        stroke: { width: 0 },
        grid: {
            borderColor: t.grid,
            strokeDashArray: 3,
            padding: { left: 4, right: 8, top: -8, bottom: 0 },
        },
        states: {
            hover: { filter: { type: 'darken', value: 0.92 } },
            active: { filter: { type: 'none' } },
        },
        tooltip: { theme: isDarkMode ? 'dark' : 'light', style: { fontSize: '12px', fontFamily: '"DM Sans", sans-serif' } },
    };
};

export const axisLabelStyle = (isDarkMode, size = '12px') => ({
    colors: getChartTokens(isDarkMode).text,
    fontSize: size,
    fontWeight: 500,
    fontFamily: '"DM Sans", sans-serif',
});
