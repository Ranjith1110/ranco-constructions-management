// The editable colour tokens, per company. Server-owned: only these names are accepted, only #RRGGBB values, and the CSS below is the
// only CSS the palette can produce. Defaults mirror client/src/index.css (tests/themeTokens.test.js keeps them in step).
// Each theme lists its default and the stylesheet variables that follow the token in that theme. `tints` are badge
// backgrounds and borders derived from an overridden status colour, so a changed colour keeps a matching badge.

const t = (key, group, label, description, light, dark, tints) => ({
    key, group, label, description,
    light: { default: light[0], vars: light.slice(1).map((v) => `--cms-${v}`) },
    dark: { default: dark[0], vars: dark.slice(1).map((v) => `--cms-${v}`) },
    ...(tints ? { tints: tints.map((name) => ({ bg: `--cms-${name}-bg`, line: `--cms-${name}-line` })) } : {}),
});

export const THEME_MODES = Object.freeze(['light', 'dark']);
export const TINT = Object.freeze({ bg: 0.07, line: 0.35 });

export const THEME_TOKENS = Object.freeze([
    t('header', 'Brand', 'Header and menu', 'Sidebar menu and brand colour', ['#0A3A34', 'chrome', 'brand', 'primary', 'nav-icon', 'nav-avatar-bg'], ['#1E1F22', 'chrome', 'nav-avatar-text']),
    t('marker', 'Brand', 'Active tab marker', 'Small indicator for the current menu item or tab', ['#FF6F00', 'accent'], ['#008EDE', 'accent']),
    t('pending', 'Brand', 'Pending', 'Pending status text', ['#C25200', 'pending'], ['#FF8533', 'pending'], ['pending']),
    t('paid', 'Brand', 'Paid', 'Paid status text', ['#0D5F53', 'paid'], ['#3BD48F', 'paid'], ['paid']),
    t('softCard', 'Brand', 'Soft cards', 'Soft highlight cards', ['#D6EEE7', 'soft', 'brand-subtle', 'indigo-bg'], ['#1A2D38', 'soft', 'brand-subtle']),
    t('canvas', 'Brand', 'App background', 'Background behind cards', ['#FBFBFB', 'canvas'], ['#111213', 'canvas']),
    t('card', 'Brand', 'Cards', 'Cards, tables and panels', ['#FFFFFF', 'surface'], ['#1E1F22', 'surface']),
    t('border', 'Brand', 'Borders', 'Card and table borders', ['#E8E8E8', 'line', 'nav-line', 'neutral-line', 'chart-grid'], ['#3C3F48', 'line', 'chart-grid']),
    t('text', 'Brand', 'Main text and button', 'Body text and the main button', ['#161616', 'ink', 'brand-fill', 'btn2-text'], ['#E4E8F1', 'ink']),
    t('bodyText', 'Brand', 'Body text', 'Running text in the dark theme', ['#161616'], ['#D3D6DE', 'ink-2', 'btn2-text']),
    t('mutedText', 'Brand', 'Secondary text', 'Hints, labels and secondary text', ['#5F6B67', 'muted', 'nav-muted', 'neutral', 'chart-text'], ['#A7ACB7', 'muted', 'neutral', 'chart-text']),

    t('navbar', 'Navigation', 'Top bar', 'Top navigation bar background', ['#FFFFFF', 'nav-bg'], ['#1E1F22', 'nav-bg']),
    t('navbarText', 'Navigation', 'Top bar text', 'Text in the top bar', ['#161616', 'nav-text'], ['#D3D6DE', 'nav-text']),
    t('menuText', 'Navigation', 'Menu text', 'Sidebar menu text', ['#FFFFFF', 'chrome-text'], ['#D3D6DE', 'chrome-text']),
    t('menuHover', 'Navigation', 'Menu hover', 'Hovered sidebar item', ['#0D5F53', 'chrome-hover'], ['#2A3236', 'chrome-hover', 'nav-hover']),
    t('menuIcon', 'Navigation', 'Active menu icon', 'Icon of the current menu item', ['#D6EEE7', 'chrome-icon-active'], ['#E4E8F1', 'chrome-icon-active', 'nav-avatar-bg']),

    // Dark theme only: in the light theme the main button follows the main text colour.
    t('primaryButton', 'Buttons and controls', 'Main button', 'Main button and primary highlights', ['#161616'], ['#0576AD', 'brand-fill', 'primary']),
    t('buttonText', 'Buttons and controls', 'Button text', 'Text on the main button', ['#FFFFFF', 'on-brand'], ['#FFFFFF', 'on-brand', 'on-primary']),
    t('buttonHover', 'Buttons and controls', 'Button hover', 'Main button when hovered', ['#333333', 'brand-hover'], ['#005E89', 'brand-hover']),
    t('buttonPressed', 'Buttons and controls', 'Button pressed', 'Main button while pressed', ['#000000', 'brand-pressed'], ['#025479', 'brand-pressed']),
    t('secondaryButton', 'Buttons and controls', 'Secondary button', 'Secondary button background', ['#FFFFFF', 'btn2-bg'], ['#2B2D32', 'btn2-bg']),
    t('secondaryButtonBorder', 'Buttons and controls', 'Secondary button border', 'Secondary button outline', ['#C9D3CF', 'btn2-line'], ['#575A61', 'btn2-line']),
    t('inputBorder', 'Buttons and controls', 'Input border', 'Outline of inputs and dropdowns', ['#8A9692', 'input-line'], ['#6B6E75', 'input-line']),
    t('focus', 'Buttons and controls', 'Focus ring', 'Keyboard focus outline', ['#0D5F53', 'ring', 'nav-ring', 'nav-field-focus-line'], ['#77B8DD', 'ring']),
    t('link', 'Buttons and controls', 'Links', 'Links and highlighted text', ['#0D5F53', 'accent-text'], ['#008EDE', 'accent-text']),

    t('linkContrast', 'Buttons and controls', 'Links on tinted surfaces', 'Links on hovered, selected and nested surfaces', ['#0D5F53'], ['#77B8DD', 'link-contrast']),
    t('elevated', 'Surfaces', 'Raised surfaces', 'Menus, dialogs and dropdown lists', ['#FFFFFF', 'elevated'], ['#1E1F22', 'elevated']),
    t('subtle', 'Surfaces', 'Table headers', 'Table headers and quiet panels', ['#F6F7F6', 'subtle'], ['#2B2D32', 'subtle']),
    t('hover', 'Surfaces', 'Row hover', 'Hovered rows and items', ['#F1F3F2', 'hover', 'btn2-hover'], ['#31383C', 'hover']),
    t('selected', 'Surfaces', 'Selected', 'Selected rows and items', ['#D6EEE7', 'selection', 'nav-active'], ['#1A2D38', 'selection']),

    t('success', 'Status', 'Success', 'Success and approved', ['#0D5F53', 'success', 'success-fill', 'indigo', 'chart-positive'], ['#3BD48F', 'success', 'indigo', 'chart-positive'], ['success']),
    t('warning', 'Status', 'Warning', 'Warnings', ['#C25200', 'warning', 'orange'], ['#FF8533', 'warning', 'orange'], ['warning', 'orange']),
    t('error', 'Status', 'Error', 'Errors and destructive actions', ['#B91C1C', 'danger', 'danger-fill', 'chart-negative'], ['#F66B6B', 'danger', 'chart-negative'], ['danger']),
    t('info', 'Status', 'Information', 'Informational notices', ['#0369A1', 'info'], ['#4AC1CE', 'info'], ['info']),

    t('chart1', 'Charts', 'Chart colour 1', 'First data series', ['#0A3A34', 'chart-1'], ['#78E08F', 'chart-1']),
    t('chart2', 'Charts', 'Chart colour 2', 'Second data series', ['#3E9C82', 'chart-2'], ['#60A3BC', 'chart-2']),
    t('chart3', 'Charts', 'Chart colour 3', 'Third data series', ['#5F6B67', 'chart-3'], ['#4969BD', 'chart-3']),
    t('chart4', 'Charts', 'Chart colour 4', 'Fourth data series', ['#9AD3C2', 'chart-4'], ['#E55039', 'chart-4']),
    t('chart5', 'Charts', 'Chart colour 5', 'Fifth data series', ['#C25200', 'chart-5'], ['#F6B93B', 'chart-5']),
    t('chart6', 'Charts', 'Chart colour 6', 'Sixth data series', ['#0A3A34'], ['#C062B0', 'chart-6']),
    t('chart7', 'Charts', 'Chart colour 7', 'Seventh data series', ['#3E9C82'], ['#02CEC9', 'chart-7']),
]);

// Readability pairs checked before publishing: [text or control, background, minimum WCAG ratio, what it is].
// 'buttonFill' is the main button's background: `text` in the light theme, `primaryButton` in the dark theme.
export const CONTRAST_PAIRS = Object.freeze([
    ['text', 'canvas', 4.5, 'Main text on the app background'],
    ['text', 'card', 4.5, 'Main text on cards'],
    ['text', 'elevated', 4.5, 'Main text on menus and dialogs'],
    ['text', 'subtle', 4.5, 'Main text on table headers'],
    ['text', 'softCard', 4.5, 'Main text on soft cards'],
    ['text', 'secondaryButton', 4.5, 'Secondary button text'],
    ['bodyText', 'card', 4.5, 'Body text on cards'],
    ['mutedText', 'card', 4.5, 'Secondary text on cards'],
    ['mutedText', 'canvas', 4.5, 'Secondary text on the app background'],
    ['buttonText', 'buttonFill', 4.5, 'Main button text'],
    ['buttonText', 'buttonHover', 4.5, 'Main button text on hover'],
    ['buttonText', 'buttonPressed', 4.5, 'Main button text while pressed'],
    ['menuText', 'header', 4.5, 'Menu text'],
    ['menuText', 'menuHover', 4.5, 'Menu text on hover'],
    ['navbarText', 'navbar', 4.5, 'Top bar text'],
    ['link', 'card', 4.5, 'Links on cards'],
    ['inputBorder', 'card', 3, 'Input border on cards'],
    ['focus', 'card', 3, 'Focus ring on cards'],
    ['focus', 'canvas', 3, 'Focus ring on the app background'],
]);
// Status text against its own badge background. The fixed badge colours are those in client/src/index.css.
export const STATUS_PAIRS = Object.freeze({
    pending: { light: ['#FFFBF7'], dark: ['#271D13'] },
    paid: { light: ['#EEF8F5'], dark: ['#192B21'] },
    success: { light: ['#EEF8F5'], dark: ['#192B21'] },
    warning: { light: ['#FFFBF7'], dark: ['#271D13'] },
    error: { light: ['#FEF2F2'], dark: ['#2C1B1C'] },
    info: { light: ['#F0F9FF'], dark: ['#2C2E34'] },
});
