import { Link } from 'react-router-dom';
import { SMS_PROGRAM } from '@/lib/sms-consent';
import { ContactEmail, LegalPage, List, P, Section } from '@/routes/legal/legal-page';
import { SmsOptInForm } from '@/routes/me/text-messages';

/**
 * /text-messages: how a member says yes to texts, for anybody to read.
 *
 * The form is behind sign-in on Me, and Twilio refused the 2026-10-12
 * campaign because its reviewers could not see the opt-in. This page draws
 * the same form, doing nothing, with the program's terms. Name it as the
 * campaign's opt-in proof.
 */
export default function TextMessagesPage() {
  return (
    <LegalPage title="Text messages" updated="November 30, 2026">
      <Section title="What they are">
        <P>
          {SMS_PROGRAM} come from The SCI Club, a private community for adults living with spinal
          cord injury and their families, operated by Alfred Shaheen. We text only members who say
          yes: reminders for events they are going to, reminders to finish their profile or connect
          with members, and notifications of new messages.
        </P>
      </Section>

      <Section title="How members say yes">
        <P>
          Members can say yes in two places. While joining, the optional phone-number step has a
          separate box with the same words. Later, a member opens Me → Settings, presses Get texts
          under Text messages, and sees this form. Either way they type their mobile number and tick
          the box themselves; it is never ticked for them, and Text me stays off until they do.
          Saying yes is not required to be a member. We keep the number, the time and the words they
          agreed to.
        </P>
        <figure className="my-4 rounded-[17px] border border-line bg-paper p-3.5">
          <figcaption className="sr-only">The form on Me → Settings, as members see it</figcaption>
          <p className="mb-2 font-bold font-head text-[0.875rem] text-ink">Text messages</p>
          <SmsOptInForm preview />
        </figure>
      </Section>

      <Section title="What members receive">
        <List>
          <li>
            “The SCI Club: Reminder, Adaptive Climbing Night is tomorrow at 6:00 PM at the community
            center. Details: thesciclub.com/events. Reply STOP to opt out.”
          </li>
          <li>
            “The SCI Club: Hi Sam, members near you can’t find you yet. Add your photo and city to
            finish your profile: thesciclub.com/me. Reply STOP to opt out.”
          </li>
          <li>
            “The SCI Club: You have 2 new messages from Jordan. Read them at thesciclub.com/chat.
            Reply STOP to opt out.”
          </li>
        </List>
      </Section>

      <Section title="Stopping, help and cost">
        <List>
          <li>Reply STOP to any text to stop them at once. You will get one text saying so.</li>
          <li>
            Reply HELP for help, or email <ContactEmail subject="Text messages" />.
          </li>
          <li>Message frequency varies. Message and data rates may apply.</li>
          <li>Carriers are not liable for delayed or undelivered messages.</li>
          <li>
            The numbers and the yes are never shared: see the{' '}
            <Link to="/privacy#text-messages" className="font-semibold text-emphasis underline">
              Privacy Policy
            </Link>{' '}
            and the{' '}
            <Link to="/terms#text-messages" className="font-semibold text-emphasis underline">
              Terms
            </Link>
            .
          </li>
        </List>
      </Section>
    </LegalPage>
  );
}
