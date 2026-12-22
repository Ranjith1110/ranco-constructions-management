import Button from '../common/Button';

// A small mock of the application, drawn only from the design tokens, so draft colours show before they are published.
const MENU = [['Dashboard', true], ['Projects', false], ['Finance', false]];

const PalettePreview = ({ mode, style, logo = '/logo.png' }) => (
    <div className={`cms-theme-${mode} ${mode === 'dark' ? 'dark' : ''} overflow-hidden rounded-lg border border-(--cms-line) bg-(--cms-canvas) text-(--cms-ink)`} style={style} data-testid="palette-preview">
        <div className="flex min-h-full">
            <div className="hidden w-32 shrink-0 flex-col gap-1 bg-(--cms-chrome) p-2 text-(--cms-chrome-text) sm:flex" aria-hidden="true">
                <p className="flex items-center gap-2 px-1 py-1 text-xs font-bold"><img src={logo} alt="" className="cms-sidebar-logo" />Ranco</p>
                {MENU.map(([label, active], i) => (
                    <span key={label} className={`relative rounded-md px-2 py-1.5 text-xs font-semibold ${active ? 'bg-(--cms-chrome-active)' : i === 1 ? 'bg-(--cms-chrome-hover)' : ''}`}>
                        {active && <span className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-(--cms-accent)" />}
                        <span className={active ? 'text-(--cms-chrome-icon-active)' : ''}>●</span> {label}
                    </span>
                ))}
            </div>
            <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between border-b border-(--cms-nav-line) bg-(--cms-nav-bg) px-3 py-2 text-(--cms-nav-text)">
                    <span className="flex items-center gap-2 text-xs font-bold"><img src={logo} alt="" className="h-6 w-6 rounded bg-white object-contain" />Top bar</span>
                    <span className="text-xs text-(--cms-nav-muted)">Signed-in user</span>
                </div>
                <div className="flex flex-col gap-3 p-3">
                    <div className="grid grid-cols-2 gap-3">
                        <div className="rounded-lg border border-(--cms-line) bg-(--cms-surface) p-3"><p className="text-xs text-(--cms-muted)">Card</p><p className="text-lg font-bold">Heading</p><a className="text-xs font-semibold text-(--cms-accent-text) underline">A link</a></div>
                        <div className="rounded-lg bg-(--cms-soft) p-3"><p className="text-xs">Soft card</p><p className="text-lg font-bold">Highlight</p></div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button text="Primary" />
                        <Button text="Secondary" variant="secondary" />
                    </div>
                    <div className="overflow-hidden rounded-lg border border-(--cms-line) bg-(--cms-surface) text-xs">
                        <div className="grid grid-cols-2 bg-(--cms-subtle) px-3 py-2 font-semibold text-(--cms-muted)"><span>Item</span><span>Status</span></div>
                        {[['First row', 'pending', 'Pending', ''], ['Selected row', 'paid', 'Paid', 'bg-(--cms-selection)'], ['Hovered row', 'danger', 'Error', 'bg-(--cms-hover)']].map(([name, tone, label, row]) => (
                            <div key={name} className={`grid grid-cols-2 items-center border-t border-(--cms-line) px-3 py-2 ${row}`}>
                                <span>{name}</span>
                                <span><span className="cms-badge" style={{ color: `var(--cms-${tone})`, background: `var(--cms-${tone}-bg)`, borderColor: `var(--cms-${tone}-line)` }}>{label}</span></span>
                            </div>
                        ))}
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs font-semibold">
                        {['success', 'warning', 'info'].map((tone) => <span key={tone} className="rounded-md border px-2 py-1 capitalize" style={{ color: `var(--cms-${tone})`, background: `var(--cms-${tone}-bg)`, borderColor: `var(--cms-${tone}-line)` }}>{tone}</span>)}
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-xs">
                        <span className="rounded-md border border-(--cms-input-line) bg-(--cms-surface) px-2 py-2 text-(--cms-muted)">Text input</span>
                        <span className="flex justify-between rounded-md border border-(--cms-input-line) bg-(--cms-surface) px-2 py-2 outline outline-2 outline-(--cms-ring)">Focused dropdown <span aria-hidden="true">▾</span></span>
                    </div>
                    <div className="rounded-md border border-(--cms-line) bg-(--cms-elevated) p-2 text-xs shadow-(--cms-shadow-pop)">Open menu item</div>
                    <div className="flex h-10 items-end gap-1" aria-label="Chart colours">
                        {[100, 75, 55, 40, 65].map((h, i) => <span key={h} className="w-5 rounded-t" style={{ height: `${h}%`, background: `var(--cms-chart-${i + 1})` }} />)}
                    </div>
                </div>
            </div>
        </div>
    </div>
);

export default PalettePreview;
