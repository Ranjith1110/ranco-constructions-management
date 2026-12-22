// Company Settings configuration. Calling codes are the codes the phone input offers; the list is a plain constant so
// the server and the page agree on what is supported.
export const CALLING_CODES = Object.freeze([
    ['+91', 'India'], ['+1', 'United States / Canada'], ['+44', 'United Kingdom'], ['+971', 'United Arab Emirates'], ['+966', 'Saudi Arabia'], ['+965', 'Kuwait'],
    ['+974', 'Qatar'], ['+973', 'Bahrain'], ['+968', 'Oman'], ['+65', 'Singapore'], ['+60', 'Malaysia'], ['+94', 'Sri Lanka'], ['+977', 'Nepal'], ['+880', 'Bangladesh'],
    ['+92', 'Pakistan'], ['+61', 'Australia'], ['+64', 'New Zealand'], ['+49', 'Germany'], ['+33', 'France'], ['+27', 'South Africa'],
]);
export const CALLING_CODE_VALUES = Object.freeze(CALLING_CODES.map(([code]) => code));
