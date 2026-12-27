import type {ReactNode} from 'react';
import {Plus, RefreshCw, X} from './icons';

type ImageInputProps = {
  label: string;
  accept?: string;
  disabled?: boolean;
  onFile: (file: File, input: HTMLInputElement) => void;
};

function ImageInput({label, accept = 'image/*', disabled, onFile}: ImageInputProps) {
  return (
    <input
      type="file"
      accept={accept}
      disabled={disabled}
      aria-label={label}
      onChange={({currentTarget}) => {
        const file = currentTarget.files?.[0];
        currentTarget.value = '';
        if (file) onFile(file, currentTarget);
      }}
    />
  );
}

export function AddReferenceImage({
  children,
  quick = false,
  ...input
}: ImageInputProps & {children?: ReactNode; quick?: boolean}) {
  return (
    <label
      className={quick ? 'source-quick-add' : children ? 'upload compact-upload' : 'upload'}
      title={input.label}
    >
      <Plus size={quick ? 18 : children ? 16 : 20} aria-hidden="true" />
      {children}
      <ImageInput {...input} />
    </label>
  );
}

export function ReferenceImage({
  src,
  alt,
  children,
  replaceLabel,
  removeLabel,
  onRemove,
  onReplace,
  disabled,
  accept,
}: {
  src: string;
  alt: string;
  children?: ReactNode;
  replaceLabel: string;
  removeLabel: string;
  onRemove: () => void;
  onReplace: (file: File) => void;
  disabled?: boolean;
  accept?: string;
}) {
  return (
    <div className="ref-image">
      <img src={src} alt={alt} />
      {children}
      <label className="ref-replace" title={replaceLabel}>
        <RefreshCw size={13} aria-hidden="true" />
        <ImageInput label={replaceLabel} accept={accept} disabled={disabled} onFile={onReplace} />
      </label>
      <button type="button" aria-label={removeLabel} title={removeLabel} onClick={onRemove}>
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
