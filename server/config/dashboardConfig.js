// Dashboard tunables. Schedule variance is measured in percentage points (actual progress minus time-based expected progress).
export const VARIANCE_BAND_POINTS = 5;      // within +/-5 points = on track
export const TIMELINE_LIMIT = 30;           // projects drawn on the portfolio timeline (the rest are counted, never silently dropped)
export const VARIANCE_CHART_LIMIT = 15;     // projects drawn on the variance chart
export const RECENT_LIMIT = 8;
export const STAGE_LIMIT = 10;
// Statuses that never take part in portfolio progress: a cancelled project is not part of the delivery portfolio.
export const PORTFOLIO_EXCLUDED_STATUSES = ['Cancelled'];
