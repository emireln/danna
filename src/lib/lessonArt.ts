// Bundled visual scenes for dynamic image lessons (src/assets/lessons/*.webp).
// Static imports let Vite bundle every WebP into dist/assets/ so images load instantly and offline.
import coffeeShop from '../assets/lessons/coffee-shop.webp';
import cityPark from '../assets/lessons/city-park.webp';
import morningBreakfast from '../assets/lessons/morning-breakfast.webp';
import busCommute from '../assets/lessons/bus-commute.webp';
import fruitMarket from '../assets/lessons/fruit-market.webp';
import bakeryCounter from '../assets/lessons/bakery-counter.webp';
import swimmingPool from '../assets/lessons/swimming-pool.webp';
import musicRoom from '../assets/lessons/music-room.webp';
import trainStation from '../assets/lessons/train-station.webp';
import homeKitchen from '../assets/lessons/home-kitchen.webp';
import packingSuitcase from '../assets/lessons/packing-suitcase.webp';
import sunnyBeach from '../assets/lessons/sunny-beach.webp';
import citySkyline from '../assets/lessons/city-skyline.webp';
import quietVillage from '../assets/lessons/quiet-village.webp';
import hospitalWard from '../assets/lessons/hospital-ward.webp';
import constructionSite from '../assets/lessons/construction-site.webp';
import pharmacyCounter from '../assets/lessons/pharmacy-counter.webp';
import morningJog from '../assets/lessons/morning-jog.webp';
import officeMeeting from '../assets/lessons/office-meeting.webp';
import rainyStreet from '../assets/lessons/rainy-street.webp';
import mountainHike from '../assets/lessons/mountain-hike.webp';
import stormWindow from '../assets/lessons/storm-window.webp';
import movingBoxes from '../assets/lessons/moving-boxes.webp';
import bikeRepair from '../assets/lessons/bike-repair.webp';
import codingDesk from '../assets/lessons/coding-desk.webp';
import roboticsWorkshop from '../assets/lessons/robotics-workshop.webp';
import hotelReception from '../assets/lessons/hotel-reception.webp';
import lostLuggage from '../assets/lessons/lost-luggage.webp';
import airportGate from '../assets/lessons/airport-gate.webp';
import libraryStudy from '../assets/lessons/library-study.webp';
import missedBus from '../assets/lessons/missed-bus.webp';
import lockedDoor from '../assets/lessons/locked-door.webp';
import greenCity from '../assets/lessons/green-city.webp';
import trafficJam from '../assets/lessons/traffic-jam.webp';
import newsStudio from '../assets/lessons/news-studio.webp';
import boardroomDeal from '../assets/lessons/boardroom-deal.webp';
import scienceLab from '../assets/lessons/science-lab.webp';
import conferenceStage from '../assets/lessons/conference-stage.webp';
import chessMatch from '../assets/lessons/chess-match.webp';
import orchestraHall from '../assets/lessons/orchestra-hall.webp';
import climateResearch from '../assets/lessons/climate-research.webp';
import architectureStudio from '../assets/lessons/architecture-studio.webp';

export interface LessonScene {
  src: string;
  /** Accessible description in English (translated through t() when rendered). */
  alt: string;
}

export const LESSON_IMAGES = {
  // A1 scenes
  'coffee-shop': {
    src: coffeeShop,
    alt: 'A cozy café with a barista pouring coffee behind the counter and a croissant on a wooden table.',
  },
  'city-park': {
    src: cityPark,
    alt: 'A sunny park with a person walking a brown dog and a red bicycle parked beside a wooden bench.',
  },
  'morning-breakfast': {
    src: morningBreakfast,
    alt: 'A sunlit breakfast table with cereal, orange juice, toast and an alarm clock showing seven o’clock.',
  },
  'bus-commute': {
    src: busCommute,
    alt: 'Passengers seated along both sides of a public bus aisle during a daily commute.',
  },
  'fruit-market': {
    src: fruitMarket,
    alt: 'An outdoor market stall filled with wooden crates of apples, bananas, oranges and fresh greens.',
  },
  'bakery-counter': {
    src: bakeryCounter,
    alt: 'Fresh chocolate and glazed donuts stacked neatly on a tray at a bakery.',
  },
  'swimming-pool': {
    src: swimmingPool,
    alt: 'A sunny outdoor swimming pool with lane ropes and a swimmer moving through clear blue water.',
  },
  'music-room': {
    src: musicRoom,
    alt: 'A dark acoustic guitar standing upright against a clean bright wall.',
  },

  // A2 scenes
  'train-station': {
    src: trainStation,
    alt: 'A modern train station platform with a blue train arriving, commuters holding suitcases, and an overhead clock.',
  },
  'home-kitchen': {
    src: homeKitchen,
    alt: 'A bright kitchen where two people are cooking dinner, chopping vegetables and stirring a steaming pot.',
  },
  'packing-suitcase': {
    src: packingSuitcase,
    alt: 'An open blue suitcase on a bed packed with folded clothes, sunglasses, a camera and a map.',
  },
  'sunny-beach': {
    src: sunnyBeach,
    alt: 'White foaming ocean waves rolling onto a bright turquoise beach under a clear sky.',
  },
  'city-skyline': {
    src: citySkyline,
    alt: 'A modern city skyline with tall glass skyscrapers and a wide bridge crossing a blue river.',
  },
  'quiet-village': {
    src: quietVillage,
    alt: 'Green terraced hillsides stretching across a quiet countryside valley in morning light.',
  },
  'hospital-ward': {
    src: hospitalWard,
    alt: 'A doctor in a white coat wearing a stethoscope and holding a digital tablet.',
  },
  'construction-site': {
    src: constructionSite,
    alt: 'A construction worker carrying a hammer and tools on a work belt beside a building wall.',
  },
  'pharmacy-counter': {
    src: pharmacyCounter,
    alt: 'Medicine capsules arranged neatly inside a sealed blister pack.',
  },
  'morning-jog': {
    src: morningJog,
    alt: 'Two runners jogging across a wide wooden suspension bridge in daylight.',
  },

  // B1 scenes
  'office-meeting': {
    src: officeMeeting,
    alt: 'Colleagues seated around a conference table with laptops while one person points at a rising bar chart on a whiteboard.',
  },
  'rainy-street': {
    src: rainyStreet,
    alt: 'A rainy city street at dusk with people holding colorful umbrellas on a crosswalk near a yellow taxi.',
  },
  'mountain-hike': {
    src: mountainHike,
    alt: 'A hiker standing on a rocky mountain summit watching a glowing sky above the clouds.',
  },
  'storm-window': {
    src: stormWindow,
    alt: 'Raindrops clinging to a glass windowpane during wet stormy weather.',
  },
  'moving-boxes': {
    src: movingBoxes,
    alt: 'A person placing a sealed cardboard box on a bright table beside packing supplies.',
  },
  'bike-repair': {
    src: bikeRepair,
    alt: 'Close-up of road bicycle handlebars wrapped in red tape with metal brake levers.',
  },
  'coding-desk': {
    src: codingDesk,
    alt: 'A bright desk with an open laptop, glasses, a smartphone and a green potted plant.',
  },
  'robotics-workshop': {
    src: roboticsWorkshop,
    alt: 'Close-up of an electronic circuit board with colorful slots and metallic heat sinks.',
  },
  'hotel-reception': {
    src: hotelReception,
    alt: 'A warm-lit modern hotel lounge with comfortable seating and high ceilings.',
  },
  'lost-luggage': {
    src: lostLuggage,
    alt: 'Two travelers wearing backpacks walking with rolling luggage down a bright airport walkway.',
  },

  // B2 scenes
  'airport-gate': {
    src: airportGate,
    alt: 'Travelers waiting at an airport departure gate with suitcases and passports while an airplane sits outside on the tarmac.',
  },
  'library-study': {
    src: libraryStudy,
    alt: 'Students studying with open books and laptops at long wooden tables inside a sunlit university library.',
  },
  'missed-bus': {
    src: missedBus,
    alt: 'Passengers riding inside a crowded commuter bus looking out the side windows.',
  },
  'locked-door': {
    src: lockedDoor,
    alt: 'A set of metal keys inserted in the lock of a wooden front door.',
  },
  'green-city': {
    src: greenCity,
    alt: 'A city tram running down a snowy evening street with bright headlights.',
  },
  'traffic-jam': {
    src: trafficJam,
    alt: 'Lines of cars moving slowly in heavy urban traffic with headlights turned on.',
  },
  'news-studio': {
    src: newsStudio,
    alt: 'A studio condenser microphone mounted in front of a glowing audio console.',
  },
  'boardroom-deal': {
    src: boardroomDeal,
    alt: 'Colleagues working together around a wooden table with notebooks, drinks and a laptop.',
  },

  // C1 scenes
  'science-lab': {
    src: scienceLab,
    alt: 'Two scientists in white lab coats examining a microscope and a glass flask beside a monitor showing line graphs.',
  },
  'conference-stage': {
    src: conferenceStage,
    alt: 'A speaker at a conference podium gesturing toward a screen showing wind turbines, a solar panel, and a rising chart.',
  },
  'chess-match': {
    src: chessMatch,
    alt: 'Detailed carved chess pieces lined up in a row on a wooden chessboard.',
  },
  'orchestra-hall': {
    src: orchestraHall,
    alt: 'A violinist in formal attire playing on stage facing rows of red concert hall seats.',
  },
  'climate-research': {
    src: climateResearch,
    alt: 'Tall white wind turbines standing across wide green fields under a broad sky.',
  },
  'architecture-studio': {
    src: architectureStudio,
    alt: 'Modern glass-and-steel skyscrapers rising into pale mist viewed from street level.',
  },
} as const satisfies Record<string, LessonScene>;

export type LessonImageId = keyof typeof LESSON_IMAGES;

export function lessonImage(id: string | undefined): LessonScene | null {
  if (!id || !Object.hasOwn(LESSON_IMAGES, id)) return null;
  return LESSON_IMAGES[id as LessonImageId];
}
