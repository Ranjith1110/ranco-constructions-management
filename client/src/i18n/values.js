// Display names for the fixed system values the server stores (statuses, priorities and the like). The stored value
// is never changed; anything that is not a known system value, such as a name somebody typed, is shown as it is.
import i18n from './index';

export const valueKey = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

export const tv = (value) => {
    if (typeof value !== 'string' || i18n.language === 'en-IN') return value;
    const key = valueKey(value);
    return key ? i18n.t(`values:${key}`, { defaultValue: value }) : value;
};
