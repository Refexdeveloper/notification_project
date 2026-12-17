interface ScheduleFromEmailFieldProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
}

export default function ScheduleFromEmailField({
  value,
  onChange,
  disabled,
  required,
}: ScheduleFromEmailFieldProps) {
  return (
    <div>
      <label className="block text-xs font-semibold text-foreground-700 mb-1.5">
        From{required ? ' (required)' : ''}
      </label>
      <input
        type="email"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="field-input font-mono text-xs w-full"
        placeholder="support@refexone.com"
      />
    </div>
  );
}
