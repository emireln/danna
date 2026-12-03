// Dynamic visual lessons across A1 to C1. Each lesson pairs two bundled WebP scenes with multiple-choice,
// fill-in-the-gap (with tip) and word-order questions so the learner practises describing real situations.
import { placeAnswer } from '../../lib/placement';
import type { LessonImageId } from '../../lib/lessonArt';
import { gap, lesson, order, type Draft } from '../authoring';
import type { LessonDef } from '../roadmap';

function see(image: LessonImageId, prompt: string, options: string[], answer: number, explanation: string): Draft {
  const placed = placeAnswer(options, answer, `${image}:${prompt}`);
  return { type: 'choice', image, prompt, options: placed.options, answer: placed.answer, explanation };
}

function seeGap(image: LessonImageId, text: string, explanation: string, hint: string): Draft {
  return { ...gap(text, explanation, hint), image };
}

function seeOrder(image: LessonImageId, answer: string, explanation: string): Draft {
  return { ...order(answer, explanation), image };
}

/** One visual lesson per CEFR level, placed into the first unit of that level before its practice lessons. */
export const VISUAL_LESSONS: Record<string, LessonDef> = {
  'a1-u1': lesson({
    id: 'a1-u1-visual',
    unitId: 'a1-u1',
    title: 'Look and describe: everyday places',
    blurb: 'Look at two everyday scenes and answer with words, gaps and sentences.',
    skill: 'language',
    minutes: 6,
    items: [
      see(
        'coffee-shop',
        'What do you see in this image?',
        [
          'A barista pouring coffee behind a wooden counter.',
          'A doctor talking to a patient in a clinic.',
          'A driver waiting at a red traffic light.',
          'A student writing on a classroom chalkboard.',
        ],
        0,
        'The image shows a sunny café where a barista is pouring coffee and a croissant sits on a table.',
      ),
      seeGap(
        'coffee-shop',
        'There is a warm cup of {{coffee}} and a croissant in the café.',
        'The barista is pouring hot coffee for a customer.',
        'A hot dark drink served in cafés',
      ),
      seeOrder(
        'coffee-shop',
        'The barista pours hot coffee.',
        'Subject (The barista) + verb (pours) + object (hot coffee).',
      ),
      see(
        'city-park',
        'What do you see in this image?',
        [
          'A person walking a dog near a bench and a red bicycle.',
          'A family swimming in a cold indoor pool.',
          'A waiter carrying plates in a busy restaurant.',
          'A mechanic fixing a blue bus in a garage.',
        ],
        0,
        'In the park scene, someone walks a brown dog along the path beside a bench and a red bicycle.',
      ),
      seeGap(
        'city-park',
        'A red {{bicycle}} is parked next to the wooden bench.',
        'You can see a red bicycle resting beside the bench under the trees.',
        'A two-wheeled vehicle you ride by pedalling',
      ),
      seeOrder(
        'city-park',
        'A brown dog walks in the park.',
        'Put the subject first (A brown dog), then the verb (walks), then the place (in the park).',
      ),
    ],
  }),

  'a2-u1': lesson({
    id: 'a2-u1-visual',
    unitId: 'a2-u1',
    title: 'Look and describe: travel and home',
    blurb: 'Describe a train platform and a family kitchen using past and present forms.',
    skill: 'language',
    minutes: 6,
    items: [
      see(
        'train-station',
        'What do you see in this image?',
        [
          'Commuters with suitcases waiting as a blue train arrives.',
          'Tourists taking photos from the top of a snowy mountain.',
          'Children playing football on a grassy school field.',
          'Shoppers buying fresh fruit at an outdoor market.',
        ],
        0,
        'Passengers stand behind the yellow safety line with rolling suitcases while a blue train pulls in.',
      ),
      seeGap(
        'train-station',
        'The passengers are waiting on the {{platform}} with their suitcases.',
        'Passengers wait on the platform before getting onto a train.',
        'The raised area beside the tracks where you board a train',
      ),
      seeOrder(
        'train-station',
        'The blue train is arriving now.',
        'Use the present continuous (is arriving) for an action happening right now.',
      ),
      see(
        'home-kitchen',
        'Which sentence best describes this image?',
        [
          'Two people are cooking dinner together in a bright kitchen.',
          'One person is sleeping on a sofa in a dark living room.',
          'A group of friends is eating sandwiches on the beach.',
          'A chef is baking bread alone in an empty hotel.',
        ],
        0,
        'One person is chopping fresh vegetables on a cutting board while the other stirs a steaming pot.',
      ),
      seeGap(
        'home-kitchen',
        'One person is chopping fresh {{vegetables}} on a wooden board.',
        'Tomatoes, carrots and peppers are fresh vegetables being prepared for dinner.',
        'Foods like carrots, tomatoes and peppers',
      ),
      seeOrder(
        'home-kitchen',
        'They are cooking dinner together.',
        'Present continuous (are cooking) describes what both people are doing in the scene.',
      ),
    ],
  }),

  'b1-u1': lesson({
    id: 'b1-u1-visual',
    unitId: 'b1-u1',
    title: 'Look and describe: work and weather',
    blurb: 'Practise workplace and city descriptions from real visual clues.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'office-meeting',
        'What do you see in this image?',
        [
          'Colleagues discussing a rising bar chart during a meeting.',
          'Customers returning broken phones at a repair counter.',
          'Musicians practising guitars in a recording studio.',
          'Volunteers planting young trees along a riverbank.',
        ],
        0,
        'Four colleagues sit around a conference table with laptops while a presenter points to a rising bar chart.',
      ),
      seeGap(
        'office-meeting',
        'The speaker is pointing at a rising {{chart}} on the whiteboard.',
        'A bar chart displays numbers and trends visually during a presentation.',
        'A visual diagram showing data with bars or lines',
      ),
      seeOrder(
        'office-meeting',
        'The team is reviewing the results.',
        'Subject (The team) + present continuous verb (is reviewing) + object (the results).',
      ),
      see(
        'rainy-street',
        'Which sentence best describes this image?',
        [
          'Pedestrians with umbrellas are crossing a wet city street at dusk.',
          'Cyclists are racing down a dry desert highway at noon.',
          'Sailors are folding sails on a wooden boat in calm water.',
          'Hikers are resting beside a campfire in a pine forest.',
        ],
        0,
        'People carry colorful umbrellas across the striped crosswalk while a yellow taxi waits on the wet street.',
      ),
      seeGap(
        'rainy-street',
        'People are carrying colorful {{umbrellas}} in the evening rain.',
        'Umbrellas protect pedestrians from getting wet in the rain.',
        'Handheld covers that keep the rain off you',
      ),
      seeOrder(
        'rainy-street',
        'A yellow taxi stops at the crossing.',
        'Simple present describes the scene: A yellow taxi stops at the crossing.',
      ),
    ],
  }),

  'b2-u1': lesson({
    id: 'b2-u1-visual',
    unitId: 'b2-u1',
    title: 'Look and describe: travel and study',
    blurb: 'Interpret details in an airport lounge and a university library.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'airport-gate',
        'What do you see in this image?',
        [
          'Passengers waiting at a departure gate while an airplane sits outside.',
          'Engineers assembling a bridge across a wide river canyon.',
          'Farmers harvesting golden wheat before an afternoon storm.',
          'Spectators cheering from the stands of a crowded stadium.',
        ],
        0,
        'Travelers sit in the boarding lounge holding passports and carry-on bags with a plane parked outside.',
      ),
      seeGap(
        'airport-gate',
        'The travelers are checking the {{departure}} screen before boarding.',
        'A departure screen shows gate numbers and flight statuses for outgoing planes.',
        'The act of leaving, especially a flight leaving an airport',
      ),
      seeOrder(
        'airport-gate',
        'Passengers are waiting near the gate.',
        'Place the prepositional phrase (near the gate) after the verb (are waiting).',
      ),
      see(
        'library-study',
        'Which sentence best describes this image?',
        [
          'Students are researching quietly at wooden tables surrounded by bookshelves.',
          'Athletes are stretching before a marathon on a wet running track.',
          'Actors are rehearsing a play under bright theatre spotlights.',
          'Chefs are plating desserts in a bustling hotel kitchen.',
        ],
        0,
        'The scene depicts a sunlit university library with students reading textbooks and using laptops.',
      ),
      seeGap(
        'library-study',
        'Tall wooden shelves are filled with {{books}} across the quiet hall.',
        'University libraries hold rows of reference books along tall shelves.',
        'Printed volumes you read or borrow in a library',
      ),
      seeOrder(
        'library-study',
        'Students study quietly with open laptops.',
        'Adverb of manner (quietly) follows the verb (study), before the phrase (with open laptops).',
      ),
    ],
  }),

  'c1-u1': lesson({
    id: 'c1-u1-visual',
    unitId: 'c1-u1',
    title: 'Look and describe: science and talks',
    blurb: 'Use precise academic and formal vocabulary to describe complex scenes.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'science-lab',
        'What do you see in this image?',
        [
          'Researchers wearing lab coats analysing samples and reviewing data graphs.',
          'Lawyers debating a contract inside a traditional wooden courtroom.',
          'Architects inspecting concrete pillars at an outdoor building site.',
          'Curators hanging oil paintings along a quiet museum gallery.',
        ],
        0,
        'Two scientists in lab coats and safety goggles examine a microscope and a glass flask beside data curves.',
      ),
      seeGap(
        'science-lab',
        'One researcher is examining a sample under a {{microscope}}.',
        'A microscope magnifies tiny specimens so scientists can inspect them closely.',
        'A laboratory instrument used to view tiny objects in detail',
      ),
      seeOrder(
        'science-lab',
        'The researchers carefully analyse the experimental data.',
        'Placing carefully before the main verb (analyse) sounds natural in formal English.',
      ),
      see(
        'conference-stage',
        'Which sentence best describes this image?',
        [
          'A keynote speaker is presenting clean-energy trends to an attentive auditorium.',
          'A tour guide is leading hikers along a narrow coastal cliff path.',
          'A journalist is interviewing commuters outside a busy underground station.',
          'A conductor is directing a symphony orchestra during an evening concert.',
        ],
        0,
        'The speaker stands at a podium beside a large screen displaying wind turbines, solar panels and a rising curve.',
      ),
      seeGap(
        'conference-stage',
        'The speaker gestures toward a slide on {{renewable}} energy.',
        'Wind turbines and solar panels are key sources of renewable energy.',
        'Energy from sources that naturally replenish, like wind and sun',
      ),
      seeOrder(
        'conference-stage',
        'The speaker presents compelling renewable energy trends.',
        'Adjectives (compelling, renewable) precede the noun phrase (energy trends).',
      ),
    ],
  }),
};
