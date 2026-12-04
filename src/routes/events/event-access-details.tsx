import { Accessibility } from 'lucide-react';
import { EventDescription } from '@/routes/events/rich-text';

export function EventAccessDetails({ details }: { details: string | null | undefined }) {
  if (!details?.trim()) return null;
  return (
    <section className="mt-5 rounded-[18px] border border-line bg-paper p-4">
      <h2 className="flex items-center gap-2 font-bold font-head text-[1rem] text-ink">
        <Accessibility aria-hidden="true" className="h-5 w-5 flex-none text-emphasis" />
        Accessibility
      </h2>
      {/* Written in the form's small Markdown, as the details are (the owner, 2026-12-04), and
          through the same allowlist. Plain text from before reads as it did. */}
      <EventDescription
        html=""
        text={details}
        className="mt-2 text-[0.9375rem] text-ink leading-[1.55] [overflow-wrap:anywhere] [&_a]:text-emphasis [&_a]:underline [&_h3]:mt-3 [&_h3]:font-extrabold [&_h3]:font-head [&_h3]:text-[1rem] [&_li]:ml-5 [&_ol]:mt-2 [&_ol]:list-decimal [&_p]:mt-2 [&_p:first-child]:mt-0 [&_ul]:mt-2 [&_ul]:list-disc"
      />
    </section>
  );
}
