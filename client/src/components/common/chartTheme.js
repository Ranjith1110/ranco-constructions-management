// Theme-aware ApexCharts settings shared by the dashboards.
// ApexCharts writes colours into SVG attributes, which cannot read CSS
// variables, so the token values are mirrored here for each theme.

// Ranco palette v2 (docs/development/BRAND_GUIDELINES.md). Hex values mirror the --cms-chart-* tokens in index.css.
// Charts must also carry labels or markers so colour is never the only signal.
const LIGHT = {
    series: ['#0A3A34', '#3E9C82', '#5F6B67', '#9AD3C2', '#C25200'],
    text: '#5F6B67',
    strong: '#161616',
    grid: '#E8E8E8',
    track: '#EEF0EF',
    positive: '#0D5F53',
    negative: '#B91C1C',
};

const DARK = {
    series: ['#78E08F', '#60A3BC', '#4969BD', '#E55039', '#F6B93B', '#C062B0', '#02CEC9'],
    text: '#D3D6DE',
    strong: '#E4E8F1',
    grid: '#444750',
    track: '#41434A',
    positive: '#3BD48F',
    negative: '#F66B6B',
};

// Project status colours follow the semantic status tokens, so a chart bar and its badge agree.
const STATUS_LIGHT = { planning: '#5F6B67', ongoing: '#0A3A34', 'on hold': '#C25200', completed: '#3E9C82', cancelled: '#B91C1C' };
const STATUS_DARK = { planning: '#A7ACB7', ongoing: '#60A3BC', 'on hold': '#FF8533', completed: '#3BD48F', cancelled: '#F66B6B' };
// Which palette token drives each status colour, so a Super Admin's colour change reaches the charts too.
const STATUS_TOKENS = { planning: ['mutedText', 'mutedText'], ongoing: ['header', 'chart2'], 'on hold': ['pending', 'pending'], completed: ['chart2', 'success'], cancelled: ['error', 'error'] };
let overrides = { light: {}, dark: {} };
export const setChartPalette = (values) => { overrides = { light: values?.light ?? {}, dark: values?.dark ?? {} }; };

export const statusChartColor = (isDarkMode, status, fallback) => {
    const name = String(status).toLowerCase().replace(/_/g, ' ');
    const token = STATUS_TOKENS[name]?.[isDarkMode ? 1 : 0];
    return overrides[isDarkMode ? 'dark' : 'light'][token] ?? (isDarkMode ? STATUS_DARK : STATUS_LIGHT)[name] ?? fallback;
};
// Text drawn on top of a bar: white on the light theme's dark bars, near-black on the dark theme's light bars.
export const onBarText = (isDarkMode) => (isDarkMode ? '#111213' : '#FFFFFF');

export const getChartTokens = (isDarkMode) => {
    const base = isDarkMode ? DARK : LIGHT;
    const set = overrides[isDarkMode ? 'dark' : 'light'];
    return {
        ...base,
        series: base.series.map((colour, i) => set[`chart${i + 1}`] ?? colour),
        text: set.mutedText ?? base.text,
        strong: set.text ?? base.strong,
        grid: set.border ?? base.grid,
        positive: set.success ?? base.positive,
        negative: set.error ?? base.negative,
    };
};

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
