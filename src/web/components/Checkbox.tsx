import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/utils.js';
import { Checkbox as CheckboxControl } from '@/components/ui/checkbox.js';
import { Label } from '@/components/ui/label.js';
import { Switch } from '@/components/ui/switch.js';

interface CheckboxProps {
  label: ReactNode;
  hint?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Draw the control as an on/off switch, which then has the switch role. */
  switch?: boolean;
  /** For the container: where the control sits decides its margin and its layout. */
  className?: string;
}

/** A labelled checkbox with an optional line of help tied to it. */
export function Checkbox({ label, hint, checked, onCheckedChange, disabled, switch: asSwitch = false, className }: CheckboxProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const Control = asSwitch ? Switch : CheckboxControl;
  return (
    <div className={cn('mb-4 grid grid-cols-[18px_1fr] items-center gap-x-3 gap-y-0.5 max-narrow:grid-cols-[24px_1fr]', className)}>
      <Control
        id={id}
        className={asSwitch ? undefined : 'max-narrow:size-6'}
        checked={checked}
        disabled={disabled}
        aria-describedby={hint ? hintId : undefined}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <Label htmlFor={id} className="text-[0.875rem] font-semibold max-narrow:flex max-narrow:min-h-11 max-narrow:items-center">
        {label}
      </Label>
      {hint && (
        <p className="col-start-2 text-hint text-muted-foreground" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}
