// Locale-aware display formatting. The interface language never changes the currency, time zone or stored value.
import i18n from './index';

// Arabic (UAE) is shown with Western digits, which is the usual business convention there and keeps references readable.
const tag = () => (i18n.language === 'ar-AE' ? 'ar-AE-u-nu-latn' : i18n.language || 'en-IN');
const valid = (value) => value !== null && value !== undefined && value !== '';
const date = (value) => (value instanceof Date ? value : new Date(value));

export const formatNumber = (value, options) => new Intl.NumberFormat(tag(), options).format(Number(value) || 0);
export const formatCurrency = (value, currency = 'INR', options) => formatNumber(value, { style: 'currency', currency, ...options });
export const formatPercent = (value, options) => formatNumber(value / 100, { style: 'percent', maximumFractionDigits: 1, ...options });

const formatWith = (value, options) => {
    if (!valid(value)) return '';
    const d = date(value);
    return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(tag(), options).format(d);
};
export const formatDate = (value, options = { day: '2-digit', month: 'short', year: 'numeric' }) => formatWith(value, options);
export const formatTime = (value, options = { hour: '2-digit', minute: '2-digit' }) => formatWith(value, options);
export const formatDateTime = (value, options = { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) => formatWith(value, options);
export const formatRelative = (value, unit) => new Intl.RelativeTimeFormat(tag(), { numeric: 'auto' }).format(value, unit);
/** The locale to hand to toLocaleString and Intl calls. `english` keeps the format a screen already used in English. */
export const activeLocale = (english = 'en-IN') => (i18n.language === 'en-IN' || !i18n.language ? english : tag());
