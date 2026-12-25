import { tv } from '../../i18n/values';
const RadioOption = ({ name, label, value, selectedValue, onChange }) => {
    const isSelected = selectedValue === value;
    return (
        <label
            className={`flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 py-2 text-[13px] font-medium transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-(--cms-ring) ${
                isSelected
                    ? 'border-(--cms-accent) bg-(--cms-selection) text-(--cms-accent-text)'
                    : 'border-(--cms-line-strong) bg-(--cms-surface) text-(--cms-ink-2) hover:bg-(--cms-hover)'
            }`}
        >
            <input
                type="radio"
                name={name}
                value={value}
                checked={isSelected}
                onChange={(e) => onChange(e.target.value)}
                className="sr-only"
            />
            <span
                aria-hidden="true"
                className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${isSelected ? 'border-(--cms-accent)' : 'border-(--cms-line-strong)'}`}
            >
                {isSelected && <span className="h-2 w-2 rounded-full bg-(--cms-accent)" />}
            </span>
            {tv(label)}
        </label>
    );
};

export default RadioOption;
