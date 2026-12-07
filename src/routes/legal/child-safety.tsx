import { ContactEmail, LegalPage, List, P, Section } from '@/routes/legal/legal-page';

/**
 * Child safety standards, at /child-safety: public, as Google Play asks of
 * every social app (the owner approved this wording, 2026-12-06).
 */
export default function ChildSafetyPage() {
  return (
    <LegalPage title="Child safety standards" updated="December 6, 2026">
      <P>
        The SCI Club is for adults 18 and over. We have zero tolerance for child sexual abuse and
        exploitation (CSAE), including child sexual abuse material (CSAM), grooming, sexualizing
        minors, or using the club to contact or arrange contact with a child.
      </P>

      <Section title="What we do">
        <List>
          <li>
            Anyone who posts, shares, asks for or links to such material, or tries to contact a
            minor for sexual purposes, is removed from the club at once and permanently.
          </li>
          <li>
            We take the content down and keep only what the law requires us to keep for
            investigators.
          </li>
          <li>
            We report apparent child sexual abuse material to the National Center for Missing &amp;
            Exploited Children (NCMEC) through its CyberTipline, as US law requires, and cooperate
            with law enforcement.
          </li>
        </List>
      </Section>

      <Section title="How to report">
        <P>
          In the app, tap the ••• beside any message, post or profile and choose <b>Report</b>.
          Every report is reviewed within 24 hours. You can also email{' '}
          <ContactEmail subject="Child safety" />. If a child is in immediate danger, call 911.
        </P>
      </Section>

      <Section title="Contact">
        <P>
          Questions about these standards: <ContactEmail subject="Child safety standards" />.
        </P>
      </Section>
    </LegalPage>
  );
}
