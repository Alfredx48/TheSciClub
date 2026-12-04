import { Bold, Heading, ImagePlus, Italic, Link2, List, ListOrdered } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { inlinePhotoId, inlinePhotoRef } from '@/lib/event-inline-photos';
import type { MorePhotoChange } from '@/lib/events';
import { usePhotoUrls } from '@/lib/photos';
import { type Format, RichEditor, type RichEditorHandle } from '@/routes/chat/rich-editor';
import { readLink } from '@/routes/events/event-draft';

/**
 * About it and Accessibility on the event form, written as they will look, with pictures where
 * they were pasted (the owner, 2026-12-04: "make both the details and accessibility rich text
 * boxes that allow for inline pictures to be pasted in").
 *
 * The chat reply box's editor (routes/chat/rich-editor.tsx), so what is saved is still the
 * small Markdown lib/markdown.ts draws, and a picture is a line `![Photo](photo:<id>)`. The form
 * decides whether a picture may go in and names it (`onPhotos`), and draws it until it is
 * saved (LocalPhotos). Bold, italic, a heading, two kinds of list, a link and a picture.
 */
export function EventTextEditor({
  id,
  label,
  hint,
  value,
  maxLength,
  placeholder,
  problem,
  onChange,
  onPhotos,
  readOnly = false,
}: {
  id: string;
  label: string;
  /** Said above the box, what to write. */
  hint?: string;
  value: string;
  maxLength: number;
  placeholder: string;
  /** Why a picture did not go in, said under the box. */
  problem: string | null;
  onChange: (markdown: string) => void;
  /** Pictures to put in: their names, or null when they may not. */
  onPhotos: (files: File[]) => string[] | null;
  readOnly?: boolean;
}) {
  const editor = useRef<RichEditorHandle | null>(null);
  const files = useRef<HTMLInputElement | null>(null);
  const linkField = useRef<HTMLInputElement | null>(null);
  const [linking, setLinking] = useState(false);
  const [address, setAddress] = useState('');
  const [linkProblem, setLinkProblem] = useState<string | null>(null);
  const left = maxLength - value.length;

  function addLink() {
    const read = readLink(address);
    if (!read.ok || !read.url) {
      setLinkProblem('Type a web address, like norcalsci.org/signup.');
      return;
    }
    setLinking(false);
    editor.current?.link(read.url);
  }

  const button =
    'grid h-11 w-11 flex-none place-items-center rounded-[10px] text-emphasis transition-colors hover:bg-tint';
  const tool = (kind: Format, name: string, icon: React.ReactNode) => (
    <ToolButton label={name} className={button} onClick={() => editor.current?.format(kind)}>
      {icon}
    </ToolButton>
  );
  const icon = 'h-[18px] w-[18px]';

  return (
    <>
      <p id={`${id}-label`} className="mt-4 block font-bold font-head text-[0.8125rem] text-ink">
        {label}
      </p>
      {hint ? <p className="mt-1 text-[0.71875rem] text-grey leading-[1.45]">{hint}</p> : null}
      <div className="mt-1.5 overflow-hidden rounded-[12px] border-[1.6px] border-line bg-paper focus-within:border-emphasis">
        <fieldset className="flex flex-wrap items-center gap-0.5 border-line border-b px-1 py-0.5">
          <legend className="sr-only">Formatting {label}</legend>
          {tool('bold', 'Bold', <Bold className={icon} aria-hidden="true" />)}
          {tool('italic', 'Italic', <Italic className={icon} aria-hidden="true" />)}
          {tool('heading', 'Heading', <Heading className={icon} aria-hidden="true" />)}
          {tool('bullets', 'Bulleted list', <List className={icon} aria-hidden="true" />)}
          {tool('numbers', 'Numbered list', <ListOrdered className={icon} aria-hidden="true" />)}
          <ToolButton
            label="Link"
            className={button}
            onClick={() => {
              setLinking(true);
              setAddress('');
              setLinkProblem(null);
              requestAnimationFrame(() => linkField.current?.focus());
            }}
          >
            <Link2 className={icon} aria-hidden="true" />
          </ToolButton>
          <ToolButton
            label="Add a picture"
            className={button}
            onClick={() => files.current?.click()}
          >
            <ImagePlus className={icon} aria-hidden="true" />
          </ToolButton>
          <input
            ref={files}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const chosen = Array.from(event.target.files ?? []);
              event.target.value = '';
              const names = chosen.length ? onPhotos(chosen) : null;
              if (names) editor.current?.insertPhotos(names);
            }}
          />
        </fieldset>

        {linking ? (
          <div className="flex flex-wrap items-center gap-2 border-line border-b bg-tint/40 px-2.5 py-2">
            <label htmlFor={`${id}-link`} className="font-semibold text-[0.8125rem] text-ink">
              Web address
            </label>
            <input
              id={`${id}-link`}
              ref={linkField}
              value={address}
              inputMode="url"
              onChange={(event) => {
                setAddress(event.target.value);
                setLinkProblem(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addLink();
                }
                if (event.key === 'Escape') setLinking(false);
              }}
              aria-invalid={linkProblem ? true : undefined}
              aria-describedby={linkProblem ? `${id}-link-problem` : undefined}
              placeholder="norcalsci.org/signup"
              className="min-h-[40px] min-w-0 flex-1 basis-[12em] rounded-[10px] border-[1.6px] border-line bg-paper px-3 text-[0.9375rem] text-ink outline-none focus:border-emphasis"
            />
            <button
              type="button"
              onClick={addLink}
              className="min-h-[40px] rounded-[10px] bg-action px-3.5 font-bold font-head text-[0.875rem] text-white"
            >
              Add link
            </button>
            <button
              type="button"
              onClick={() => {
                setLinking(false);
                editor.current?.focus();
              }}
              className="min-h-[40px] rounded-[10px] px-2.5 font-semibold text-[0.875rem] text-ink2"
            >
              Cancel
            </button>
            {linkProblem ? (
              <p
                id={`${id}-link-problem`}
                role="alert"
                className="w-full text-[0.78125rem] text-destructive"
              >
                {linkProblem}
              </p>
            ) : null}
          </div>
        ) : null}

        <RichEditor
          ref={editor}
          value={value}
          onChange={onChange}
          label={label}
          placeholder={placeholder}
          readOnly={readOnly}
          onPhotos={onPhotos}
        />
      </div>
      {problem ? (
        <p role="alert" className="mt-1 text-[0.78125rem] text-destructive">
          {problem}
        </p>
      ) : null}
      <p
        className={`mt-1 text-[0.71875rem] leading-[1.45] ${left < 0 ? 'text-destructive' : 'text-grey'}`}
      >
        {left < 0
          ? `${-left} characters too many. A picture takes about 45.`
          : left <= 300
            ? `${left} characters left.`
            : 'Paste a picture where you want it, or add one with the picture button.'}
      </p>
    </>
  );
}

function ToolButton({
  label,
  className,
  onClick,
  children,
}: {
  label: string;
  className: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      // Keep the selection in the editor: a pressed button would otherwise take focus first.
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={onClick}
      className={className}
    >
      {children}
    </button>
  );
}

/**
 * What draws a picture named in the words while the form is open (LocalPhotos): a new one from
 * its file, a saved one from its small copy.
 */
export function useInlinePhotoUrls(
  items: readonly MorePhotoChange[],
): (name: string) => string | undefined {
  const fresh = useMemo(
    () => items.flatMap((item) => (item.kind === 'new' ? [item] : [])),
    [items],
  );
  const [files, setFiles] = useState<Map<string, string>>(() => new Map());
  useEffect(() => {
    const made = new Map(
      fresh.map((item) => [inlinePhotoRef(item.id), URL.createObjectURL(item.file)]),
    );
    setFiles(made);
    return () => {
      for (const url of made.values()) URL.revokeObjectURL(url);
    };
  }, [fresh]);
  const kept = useMemo(
    () => items.flatMap((item) => (item.kind === 'keep' ? [item.path] : [])),
    [items],
  );
  const stored = usePhotoUrls(kept, 'thumb');
  return useCallback(
    (name: string) => {
      const local = files.get(name);
      if (local) return local;
      const path = kept.find((one) => inlinePhotoRef(inlinePhotoId(one)) === name);
      return path ? stored.get(path) : undefined;
    },
    [files, kept, stored],
  );
}
