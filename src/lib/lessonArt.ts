// Bundled visual scenes for dynamic image lessons (src/assets/lessons/*.webp).
// Static imports let Vite bundle every WebP into dist/assets/ so images load instantly and offline.
import coffeeShop from '../assets/lessons/coffee-shop.webp';
import cityPark from '../assets/lessons/city-park.webp';
import trainStation from '../assets/lessons/train-station.webp';
import homeKitchen from '../assets/lessons/home-kitchen.webp';
import officeMeeting from '../assets/lessons/office-meeting.webp';
import rainyStreet from '../assets/lessons/rainy-street.webp';
import airportGate from '../assets/lessons/airport-gate.webp';
import libraryStudy from '../assets/lessons/library-study.webp';
import scienceLab from '../assets/lessons/science-lab.webp';
import conferenceStage from '../assets/lessons/conference-stage.webp';

export interface LessonScene {
  src: string;
  /** Accessible description in English (translated through t() when rendered). */
  alt: string;
}

export const LESSON_IMAGES = {
  'coffee-shop': {
    src: coffeeShop,
    alt: 'A cozy café with a barista pouring coffee behind the counter and a croissant on a wooden table.',
  },
  'city-park': {
    src: cityPark,
    alt: 'A sunny park with a person walking a brown dog and a red bicycle parked beside a wooden bench.',
  },
  'train-station': {
    src: trainStation,
    alt: 'A modern train station platform with a blue train arriving, commuters holding suitcases, and an overhead clock.',
  },
  'home-kitchen': {
    src: homeKitchen,
    alt: 'A bright kitchen where two people are cooking dinner, chopping vegetables and stirring a steaming pot.',
  },
  'office-meeting': {
    src: officeMeeting,
    alt: 'Colleagues seated around a conference table with laptops while one person points at a rising bar chart on a whiteboard.',
  },
  'rainy-street': {
    src: rainyStreet,
    alt: 'A rainy city street at dusk with people holding colorful umbrellas on a crosswalk near a yellow taxi.',
  },
  'airport-gate': {
    src: airportGate,
    alt: 'Travelers waiting at an airport departure gate with suitcases and passports while an airplane sits outside on the tarmac.',
  },
  'library-study': {
    src: libraryStudy,
    alt: 'Students studying with open books and laptops at long wooden tables inside a sunlit university library.',
  },
  'science-lab': {
    src: scienceLab,
    alt: 'Two scientists in white lab coats examining a microscope and a glass flask beside a monitor showing line graphs.',
  },
  'conference-stage': {
    src: conferenceStage,
    alt: 'A speaker at a conference podium gesturing toward a screen showing wind turbines, a solar panel, and a rising chart.',
  },
} as const satisfies Record<string, LessonScene>;

export type LessonImageId = keyof typeof LESSON_IMAGES;

export function lessonImage(id: string | undefined): LessonScene | null {
  if (!id || !Object.hasOwn(LESSON_IMAGES, id)) return null;
  return LESSON_IMAGES[id as LessonImageId];
}
