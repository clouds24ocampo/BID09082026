/**
 * Ready-made designed emails. Original layouts written for BiDOCS, built on the practices in docs/EMAIL-BEST-PRACTICES.md:
 * one clear message, a single primary button, short copy, a header with the company, a summary card for the numbers.
 * They are starting points copied into the editor; nothing is stored until the user saves. Text in [Edit: ...] must be replaced
 * by hand (the pre-send checklist warns while it is still there).
 */
import { newBlock, newBlockId, type BlockBody, type EmailBlock, type ImageRef } from './crmEmail';

export interface Preset { id: string; label: string; description: string; subject: string; preheader: string; blocks: BlockBody[] }

const none: ImageRef = { kind: 'none' };
const header = (tagline = ''): BlockBody => ({ type: 'header', tagline });
const h = (text: string): BlockBody => ({ type: 'heading', text, align: 'left' });
const p = (text: string): BlockBody => ({ type: 'text', text, align: 'left' });
const btn = (label: string, url = 'mailto:{{sender.email}}'): BlockBody => ({ type: 'button', label, url });
const card = (title: string, rows: [string, string][]): BlockBody => ({ type: 'summary', title, rows: rows.map(([label, value]) => ({ label, value })) });
const hero: BlockBody = { type: 'hero', image: none, alt: '', link: '' };
const sign = p('Respectfully,\n{{sender.name}}\n{{company.name}}');

export const PRESETS: Preset[] = [
  {
    id: 'bid-invitation', label: 'Bid invitation / introduction', description: 'Introduce your company and invite a quotation for a project.',
    subject: 'Invitation to quote: {{project.title|your upcoming project}}', preheader: 'Project details and the deadline inside. A short reply is all we need.',
    blocks: [header('Quality supply and construction'), h('Good day, {{contact.firstName|Sir/Madam}}'),
      p('{{company.name}} would like to take part in {{org.name|your office}}\'s procurement. Below are the details of the project we are interested in.'),
      card('Project at a glance', [['Project', '{{project.title}}'], ['Reference no.', '{{project.refNo}}'], ['Approved budget', '{{project.abc}}'], ['Submission deadline', '{{project.deadline}}']]),
      btn('Reply to this invitation'), p('If another person handles this, please forward this email to them.'), sign],
  },
  {
    id: 'quotation-followup', label: 'Quotation follow-up', description: 'Send or chase a quotation with its total.',
    subject: 'Quotation {{quotation.refNo}} for {{project.title|your requirement}}', preheader: 'Our offer, total price and how to confirm.',
    blocks: [header(), h('Your quotation {{quotation.refNo}}'), p('Good day {{contact.firstName|Sir/Madam}},\n\nThank you for the opportunity. Here is a summary of our offer. The full quotation is attached.'),
      card('Quotation summary', [['Reference', '{{quotation.refNo}}'], ['Description', '{{quotation.title}}'], ['Total amount', '{{quotation.total}}']]),
      btn('Confirm or ask a question'), p('We are glad to prepare a revised offer if your requirements change.'), sign],
  },
  {
    id: 'project-update', label: 'Project update / progress', description: 'Tell a client where their project stands.',
    subject: 'Progress update: {{project.title}}', preheader: 'Where we are, what is next, and anything we need from you.',
    blocks: [header(), hero, h('Progress update'), p('Good day {{contact.firstName|Sir/Madam}},\n\nHere is the latest on {{project.title}}.'),
      card('Status', [['Reference', '{{project.refNo}}'], ['Progress', '[Edit: e.g. 45% complete]'], ['Next milestone', '[Edit: milestone and date]']]),
      p('[Edit: two or three sentences about what was done this period and what comes next.]'), btn('Reply with questions'), sign],
  },
  {
    id: 'thank-you-award', label: 'Thank-you after award', description: 'Acknowledge an awarded contract and the next steps.',
    subject: 'Thank you: {{project.title}}', preheader: 'We are honoured by your trust. Next steps below.',
    blocks: [header(), h('Thank you, {{contact.firstName|Sir/Madam}}'), p('We are grateful for the award of {{project.title}}. Our team will coordinate the next steps and submit the required documents on time.'),
      card('Award details', [['Project', '{{project.title}}'], ['Reference', '{{project.refNo}}'], ['Contract value', '{{deal.value}}']]),
      { type: 'quote', text: 'Delivering on time and as specified is how we earn the next project.', author: '{{sender.name}}, {{company.name}}' }, btn('Schedule the kick-off'), sign],
  },
  {
    id: 'payment-reminder', label: 'Payment reminder', description: 'A polite, clear reminder with the amount and reference.',
    subject: 'Friendly reminder: payment for {{quotation.refNo}}', preheader: 'A quick reminder with the amount and how to reach us.',
    blocks: [header(), h('A friendly payment reminder'), p('Good day {{contact.firstName|Sir/Madam}},\n\nThis is a gentle reminder about the payment below. If it has already been settled, please disregard this message and accept our thanks.'),
      card('Payment details', [['Reference', '{{quotation.refNo}}'], ['Amount', '{{quotation.total}}'], ['Prepared on', '{{today}}']]),
      btn('Reply with payment details'), p('Please tell us if anything is missing so we can help right away.'), sign],
  },
  {
    id: 'newsletter', label: 'Newsletter / announcement', description: 'Two highlights, a quote and one call to action.',
    subject: '{{company.name}} news for {{today}}', preheader: 'Two updates and one thing we would like you to do.',
    blocks: [header('News and updates'), hero, h('What is new'), p('Hello {{contact.firstName|there}}, here are the updates we want you to see.'),
      { type: 'columns', left: { heading: '[Edit: first update]', text: '[Edit: one or two sentences.]', image: none, alt: '' }, right: { heading: '[Edit: second update]', text: '[Edit: one or two sentences.]', image: none, alt: '' } },
      { type: 'divider' }, { type: 'quote', text: '[Edit: a short customer comment]', author: '[Edit: name, organization]' }, btn('Tell us what you think'), sign],
  },
  {
    id: 'site-visit', label: 'Event / site-visit invitation', description: 'Invite someone to a pre-bid conference, site visit or event.',
    subject: 'You are invited: {{project.title|site visit}}', preheader: 'Date, place and how to confirm your attendance.',
    blocks: [header(), hero, h('You are invited'), p('Good day {{contact.firstName|Sir/Madam}},\n\nWe would be glad to have you join us.'),
      card('Details', [['What', '[Edit: pre-bid conference / site visit / event]'], ['When', '[Edit: date and time]'], ['Where', '{{org.address|[Edit: venue]}}'], ['Contact', '{{sender.name}}']]),
      btn('Confirm attendance'), p('Please let us know of any special arrangements you need.'), sign],
  },
];

/** A fresh, independent copy of a preset's blocks (new ids), ready for the editor. */
export const instantiate = (preset: Preset): EmailBlock[] => preset.blocks.map((b) => ({ ...structuredClone(b), id: newBlockId() }) as EmailBlock);

export const blankDesign = (): EmailBlock[] => [newBlock('header'), newBlock('heading'), newBlock('text'), newBlock('button')];
