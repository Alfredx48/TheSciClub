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
    <LegalPage title="Text messages" updated="December 7, 2026">
      <Section title="What they are">
        <P>
          {SMS_PROGRAM} come from The SCI Club, a private community for adults living with spinal
          cord injury and their families, operated by Alfred Shaheen. Apart from the sign-in codes
          people ask for (below), we text only members who say yes, with updates that help them take
          part in the club: messages from members, notifications they haven’t seen, introductions to
          other members, and reminders for events they are going to and to finish their profile. The
          club sends no advertising.
        </P>
      </Section>

      {/* Sent from the club's own number, so the campaign covers them too
          (the owner, 2026-12-07). The sample is Auth's SMS template. */}
      <Section title="Sign-in codes">
        <P>
          Anybody can sign in or join by text. On the sign-in screen they type their own US mobile
          number and press Text me a code; only then do we text that number one 6-digit code, such
          as: “The SCI Club: your sign-in code is 482913. It expires in 10 minutes. Don’t share it
          with anyone. Text STOP to opt out.” A member who adds a number to sign in with on Me →
          Account gets one code the same way, to confirm it. A code is sent only when asked for, and
          asking for one is not a yes to the texts below. Replying STOP stops sign-in codes too,
          until you reply START.
        </P>
      </Section>

      <Section title="How members say yes">
        <P>
          Members can say yes in two places. While joining, the optional phone-number step has a
          separate box with the same words. Later, a member opens Me → Account, presses Get texts
          under Texts from the club, and sees this form. Either way they type their mobile number
          and tick the box themselves; it is never ticked for them, and Text me stays off until they
          do. Saying yes is not required to be a member. We keep the number, the time and the words
          they agreed to.
        </P>
        <figure className="my-4 rounded-[17px] border border-line bg-paper p-3.5">
          <figcaption className="sr-only">The form on Me → Account, as members see it</figcaption>
          <p className="mb-2 font-bold font-head text-[0.875rem] text-ink">Texts from the club</p>
          <SmsOptInForm preview />
        </figure>
      </Section>

      {/* The Twilio campaign's sample messages, word for word. */}
      <Section title="What members receive">
        <List>
          <li>
            “The SCI Club: Hi [Name], your profile is almost done. Add your photo and city so
            members near you can find you: https://thesciclub.com/me. Reply STOP to opt out.”
          </li>
          <li>
            “The SCI Club: [Name] sent you a message. Read and reply at https://thesciclub.com/chat.
            Reply STOP to opt out.”
          </li>
          <li>
            “The SCI Club: [Admin name] has connected you with [Name]. Say hello:
            https://thesciclub.com/introductions/[ID]. Reply STOP to opt out.”
          </li>
          <li>
            “The SCI Club: Reminder, [Event] is tomorrow at [Time] at [Place]. Details:
            https://thesciclub.com/events/[ID]. Reply STOP to opt out.”
          </li>
          <li>
            “The SCI Club: You have [3] unread notifications in the club. See them at
            https://thesciclub.com/notifications. Reply STOP to opt out.”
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
