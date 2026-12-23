/** Private concept page content. Pure and client-safe. Everything shown is typed or confirmed by the team; nothing is invented. */
import { text } from '@/lib/validate';

export const LOOKS = {
  evergreen: { name: 'Evergreen', page: '#fbfdf9', ink: '#10271c', soft: '#e3efe2', accent: '#1f6b43', onAccent: '#ffffff' },
  brick: { name: 'Brick', page: '#fffdfb', ink: '#3d0c11', soft: '#ffe3dc', accent: '#b3261a', onAccent: '#ffffff' },
  dusk: { name: 'Dusk', page: '#111827', ink: '#f8f4ea', soft: '#1f2a3d', accent: '#f4b942', onAccent: '#1b1405' },
  clinic: { name: 'Clinic', page: '#ffffff', ink: '#0d2b3e', soft: '#e2f0f7', accent: '#0a6c94', onAccent: '#ffffff' },
} as const;
export type LookId = keyof typeof LOOKS;
export const LOOK_IDS = Object.keys(LOOKS) as LookId[];

export type Concept = { headline: string; intro: string; services: { title: string; text: string }[]; button: string; look: LookId };
export const CONCEPT_DAYS = 14;

/** Cleaned content, or the message to show. */
export function cleanConcept(input: Record<string, unknown>): Concept | string {
  const headline = text(input.headline, 90, 3);
  const intro = text(input.intro, 300, 10);
  const button = text(input.button, 30, 2);
  if (!headline) return 'Write a headline of 3 to 90 characters.';
  if (!intro) return 'Write an introduction of 10 to 300 characters.';
  if (!button) return 'Write the button text, up to 30 characters.';
  if (!LOOK_IDS.includes(input.look as LookId)) return 'Choose a look.';
  const services = Array.isArray(input.services) ? input.services.map((s) => ({ title: text(s?.title, 60, 2), text: text(s?.text, 200, 5) })) : [];
  if (services.length < 1 || services.length > 6 || services.some((s) => !s.title || !s.text)) return 'Add 1 to 6 services, each with a name and a short description.';
  return { headline, intro, button, look: input.look as LookId, services: services as Concept['services'] };
}
