// Dynamic visual lessons across every unit from A1 to C1 (21 units, 42 bundled WebP scenes).
// Each lesson pairs two bundled scenes with multiple-choice, fill-in-the-gap (with tip) and word-order items.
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

/** One visual lesson per general-path unit, placed before the unit's practice lessons. */
export const VISUAL_LESSONS: Record<string, LessonDef> = {
  // ── A1 ────────────────────────────────────────────────────────────────────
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

  'a1-u2': lesson({
    id: 'a1-u2-visual',
    unitId: 'a1-u2',
    title: 'Look and describe: morning routine',
    blurb: 'Describe breakfast, time and riding the bus to work or school.',
    skill: 'language',
    minutes: 6,
    items: [
      see(
        'morning-breakfast',
        'What do you see in this image?',
        [
          'Cereal, toast, orange juice and an alarm clock on a sunny table.',
          'Two children playing basketball in a dark gym.',
          'A chef cutting fish in a crowded restaurant.',
          'A woman reading a book on a snowy train.',
        ],
        0,
        'The table is set for breakfast with cereal, toast, orange juice and a clock showing seven o’clock.',
      ),
      seeGap(
        'morning-breakfast',
        'I eat {{breakfast}} at seven o’clock every morning.',
        'Cereal, toast and orange juice are typical morning breakfast foods.',
        'The first meal of the day',
      ),
      seeOrder(
        'morning-breakfast',
        'I drink orange juice every morning.',
        'Simple present habit: subject (I) + verb (drink) + object (orange juice) + time (every morning).',
      ),
      see(
        'bus-commute',
        'Which sentence best describes this image?',
        [
          'Passengers sit along the aisle inside a public bus.',
          'People eat dinner around a campfire in the forest.',
          'Swimmers race across a sunny swimming pool.',
          'Shoppers choose apples at a street market.',
        ],
        0,
        'You can see commuters seated on both sides of the aisle inside a busy bus.',
      ),
      seeGap(
        'bus-commute',
        'Many people take the {{bus}} to work in the morning.',
        'The photo shows passengers sitting inside a city bus.',
        'A large road vehicle that carries many passengers',
      ),
      seeOrder(
        'bus-commute',
        'People sit inside the bus.',
        'Keep simple present order: People + sit + inside the bus.',
      ),
    ],
  }),

  'a1-u3': lesson({
    id: 'a1-u3-visual',
    unitId: 'a1-u3',
    title: 'Look and describe: food and shops',
    blurb: 'Name fresh fruit at the market and sweet treats at the bakery.',
    skill: 'language',
    minutes: 6,
    items: [
      see(
        'fruit-market',
        'What do you see in this image?',
        [
          'A street market stall with crates of apples, bananas and oranges.',
          'A quiet library with students reading at wooden desks.',
          'An empty airport gate with planes parked outside.',
          'A cold street with cars stuck in evening traffic.',
        ],
        0,
        'The outdoor stall displays crates of fresh fruit while a shopper carries a woven basket.',
      ),
      seeGap(
        'fruit-market',
        'She buys fresh {{fruit}} and vegetables at the outdoor market.',
        'Apples, bananas and oranges are all fresh fruit.',
        'Sweet plant foods such as apples, oranges and bananas',
      ),
      seeOrder(
        'fruit-market',
        'They sell fresh apples here.',
        'Subject (They) + verb (sell) + noun phrase (fresh apples) + place (here).',
      ),
      see(
        'bakery-counter',
        'Which sentence best describes this image?',
        [
          'Chocolate and glazed donuts are stacked on a bakery tray.',
          'Fresh fish is packed on ice at a harbour stall.',
          'Hot soup is poured into bowls in a home kitchen.',
          'Green tea is served beside a window during a storm.',
        ],
        0,
        'The close-up shows sweet chocolate and glazed donuts arranged on a bakery tray.',
      ),
      seeGap(
        'bakery-counter',
        'The {{bakery}} sells fresh chocolate donuts every day.',
        'A bakery is a shop where bread, cakes and donuts are made and sold.',
        'A shop that bakes and sells bread, cakes and pastries',
      ),
      seeOrder(
        'bakery-counter',
        'These donuts look very sweet.',
        'Subject (These donuts) + linking verb (look) + adjective phrase (very sweet).',
      ),
    ],
  }),

  'a1-u4': lesson({
    id: 'a1-u4-visual',
    unitId: 'a1-u4',
    title: 'Look and describe: skills and hobbies',
    blurb: 'Talk about what people can do, from swimming to playing music.',
    skill: 'language',
    minutes: 6,
    items: [
      see(
        'swimming-pool',
        'What do you see in this image?',
        [
          'A swimmer moving through clear blue water in an outdoor pool.',
          'A cyclist repairing a tire beside a red toolbox.',
          'A scientist looking through a microscope in a lab.',
          'A baker carrying bread trays behind a glass counter.',
        ],
        0,
        'A swimmer practises freestyle laps in a sunny outdoor swimming pool with lane ropes.',
      ),
      seeGap(
        'swimming-pool',
        'He can {{swim}} very fast in the outdoor pool.',
        'After can, use the base verb swim.',
        'To move through water using your arms and legs',
      ),
      seeOrder(
        'swimming-pool',
        'She can swim very well.',
        'Modal can comes between the subject (She) and the base verb (swim).',
      ),
      see(
        'music-room',
        'What do you see in this image?',
        [
          'A black acoustic guitar standing against a white wall.',
          'A wooden chessboard lined with carved dark pieces.',
          'A red bicycle parked beside a wooden park bench.',
          'A pair of glasses resting next to an open laptop.',
        ],
        0,
        'The photo clearly shows a dark acoustic guitar leaning upright against a bright wall.',
      ),
      seeGap(
        'music-room',
        'My sister can play the {{guitar}} and sing.',
        'We say play the guitar for musical instruments.',
        'A stringed musical instrument you strum or pluck',
      ),
      seeOrder(
        'music-room',
        'I can play the guitar.',
        'Use can + base verb (play) + the instrument (the guitar).',
      ),
    ],
  }),

  // ── A2 ────────────────────────────────────────────────────────────────────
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

  'a2-u2': lesson({
    id: 'a2-u2-visual',
    unitId: 'a2-u2',
    title: 'Look and describe: holiday plans',
    blurb: 'Talk about packing a suitcase and getting ready for a beach trip.',
    skill: 'language',
    minutes: 6,
    items: [
      see(
        'packing-suitcase',
        'What do you see in this image?',
        [
          'An open blue suitcase with folded clothes, sunglasses, a camera and a map.',
          'A doctor holding a tablet inside a bright hospital corridor.',
          'Cars lined up in heavy traffic under an evening sky.',
          'A violinist practising alone on a large theatre stage.',
        ],
        0,
        'Everything for a holiday is laid out inside and around an open blue suitcase on a bed.',
      ),
      seeGap(
        'packing-suitcase',
        'She is going to pack her {{suitcase}} tonight for the holiday.',
        'Clothes, a camera and sunglasses are packed into a suitcase before travelling.',
        'A large rectangular bag used to carry clothes on a trip',
      ),
      seeOrder(
        'packing-suitcase',
        'We are going to travel tomorrow.',
        'Use be going to + base verb (travel) for a planned future trip.',
      ),
      see(
        'sunny-beach',
        'Which sentence best describes this image?',
        [
          'Bright turquoise ocean waves roll onto a sunny beach.',
          'Thick snow covers a quiet city tram at midnight.',
          'Dark rain clouds gather above tall glass skyscrapers.',
          'Green hills rise behind a crowded outdoor fruit market.',
        ],
        0,
        'White foamy waves break gently onto the shore under a clear blue sky.',
      ),
      seeGap(
        'sunny-beach',
        'Next summer, we will relax by the blue {{ocean}}.',
        'The picture shows clear blue ocean waves reaching the sandy shore.',
        'A very large body of salt water',
      ),
      seeOrder(
        'sunny-beach',
        'The ocean waves look calm today.',
        'Subject (The ocean waves) + verb (look) + adjective (calm) + time (today).',
      ),
    ],
  }),

  'a2-u3': lesson({
    id: 'a2-u3-visual',
    unitId: 'a2-u3',
    title: 'Look and describe: city and countryside',
    blurb: 'Compare a busy modern skyline with peaceful green hills.',
    skill: 'language',
    minutes: 6,
    items: [
      see(
        'city-skyline',
        'What do you see in this image?',
        [
          'A modern city skyline with tall skyscrapers and a bridge over a river.',
          'A wooden front door with metal keys hanging from the lock.',
          'Medicine capsules sealed inside a silver foil blister pack.',
          'A bright café table with fresh pastries and hot coffee.',
        ],
        0,
        'Tall glass skyscrapers line the waterfront beside a wide bridge crossing the river.',
      ),
      seeGap(
        'city-skyline',
        'The downtown buildings are much {{taller}} than houses in a small town.',
        'Taller is the comparative form of tall.',
        'Comparative form of “tall”',
      ),
      seeOrder(
        'city-skyline',
        'The city is busier than the village.',
        'Comparative structure: subject + is + comparative adjective (busier) + than + noun.',
      ),
      see(
        'quiet-village',
        'Which sentence best describes this image?',
        [
          'Lush green terraced hillsides stretch peacefully across the countryside.',
          'Two runners sprint across a busy city bridge in the morning.',
          'Engineers inspect circuit boards inside a bright robotics lab.',
          'Travelers rush down an airport terminal carrying heavy bags.',
        ],
        0,
        'Stepped green fields wind across quiet rural hills bathed in soft sunlight.',
      ),
      seeGap(
        'quiet-village',
        'Life in the {{countryside}} is usually quieter than life in a big city.',
        'The green terraced hills represent a peaceful countryside landscape.',
        'Land and villages outside towns and cities',
      ),
      seeOrder(
        'quiet-village',
        'The green hills are very peaceful.',
        'Place the adverb (very) directly before the adjective (peaceful).',
      ),
    ],
  }),

  'a2-u4': lesson({
    id: 'a2-u4-visual',
    unitId: 'a2-u4',
    title: 'Look and describe: jobs and workplaces',
    blurb: 'Talk about doctors, builders and the tools people use at work.',
    skill: 'language',
    minutes: 6,
    items: [
      see(
        'hospital-ward',
        'What do you see in this image?',
        [
          'A doctor in a white coat wearing a stethoscope and holding a tablet.',
          'A barista pouring hot coffee behind a wooden café counter.',
          'A hiker watching the sunset from a rocky mountain top.',
          'A guitarist performing on stage in a dark theatre.',
        ],
        0,
        'The photo shows a medical doctor wearing a white coat and stethoscope while reading a tablet.',
      ),
      seeGap(
        'hospital-ward',
        'A {{doctor}} uses a stethoscope to check a patient’s heartbeat.',
        'Doctors wear white coats and use stethoscopes in hospitals and clinics.',
        'A trained medical professional who treats sick people',
      ),
      seeOrder(
        'hospital-ward',
        'Doctors must check patient notes carefully.',
        'Modal must + base verb (check) expresses an important job rule.',
      ),
      see(
        'construction-site',
        'Which sentence best describes this image?',
        [
          'A construction worker wears a hammer and tools clipped to his belt.',
          'A receptionist hands a room key to a guest at a hotel desk.',
          'Two friends cook dinner together in a bright apartment.',
          'Students review textbooks at a long wooden library table.',
        ],
        0,
        'You can see a builder standing beside a wall with a hammer and utility tools on his belt.',
      ),
      seeGap(
        'construction-site',
        'The builder carries a {{hammer}} and other tools on his belt.',
        'A hammer is hanging clearly from the worker’s belt.',
        'A hand tool with a heavy head used for hitting nails',
      ),
      seeOrder(
        'construction-site',
        'Workers have to wear safe clothes.',
        'Use have to + base verb (wear) to express a workplace obligation.',
      ),
    ],
  }),

  'a2-u5': lesson({
    id: 'a2-u5-visual',
    unitId: 'a2-u5',
    title: 'Look and describe: health and exercise',
    blurb: 'Practise medicine, fitness and healthy-advice expressions.',
    skill: 'language',
    minutes: 6,
    items: [
      see(
        'pharmacy-counter',
        'What do you see in this image?',
        [
          'Red and yellow medicine capsules sealed inside a blister pack.',
          'Fresh apples and bananas stacked in wooden market crates.',
          'Silver keys hanging inside the metal lock of a wooden door.',
          'Colorful glass flasks resting on a scientific workbench.',
        ],
        0,
        'The close-up shows medicine capsules packaged neatly in a foil blister pack.',
      ),
      seeGap(
        'pharmacy-counter',
        'You should follow the instructions before taking any {{medicine}}.',
        'Capsules and pills are common forms of medicine.',
        'A substance or pill taken to treat an illness',
      ),
      seeOrder(
        'pharmacy-counter',
        'You should rest when you feel sick.',
        'Use should + base verb (rest) to give friendly health advice.',
      ),
      see(
        'morning-jog',
        'Which sentence best describes this image?',
        [
          'Two runners are jogging across a wide wooden bridge in daylight.',
          'Passengers are waiting quietly at an airport departure gate.',
          'A speaker is presenting clean-energy slides in an auditorium.',
          'Colleagues are discussing notes around an office table.',
        ],
        0,
        'Two people in athletic clothes run side by side along the wooden walkway of a bridge.',
      ),
      seeGap(
        'morning-jog',
        'Regular {{exercise}} like running helps you stay strong and healthy.',
        'Jogging outdoors is a great form of daily exercise.',
        'Physical activity done to stay fit and healthy',
      ),
      seeOrder(
        'morning-jog',
        'They go running on the bridge.',
        'We say go running for the activity, followed by the place (on the bridge).',
      ),
    ],
  }),

  // ── B1 ────────────────────────────────────────────────────────────────────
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

  'b1-u2': lesson({
    id: 'b1-u2-visual',
    unitId: 'b1-u2',
    title: 'Look and describe: nature and weather',
    blurb: 'Connect outdoor adventures and rainy skies with conditional sentences.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'mountain-hike',
        'What do you see in this image?',
        [
          'A hiker standing on a rocky mountain summit watching the glowing sky.',
          'A baker arranging trays of sweet pastries behind glass.',
          'A commuter waiting on a subway platform with headphones.',
          'Two scientists testing liquid samples in a laboratory.',
        ],
        0,
        'The hiker stands on top of rocky peaks above the clouds as the horizon glows.',
      ),
      seeGap(
        'mountain-hike',
        'If the weather stays clear, we will reach the {{summit}} before sunset.',
        'The hiker has reached the rocky mountain summit.',
        'The highest point or top of a mountain',
      ),
      seeOrder(
        'mountain-hike',
        'If we leave early, we will see the sunrise.',
        'First conditional: If + present simple (leave), subject + will + base verb (see).',
      ),
      see(
        'storm-window',
        'Which sentence best describes this image?',
        [
          'Sparkling raindrops cling to a glass windowpane during wet weather.',
          'White ocean waves break across a bright sandy beach.',
          'Tall wind turbines spin across a sunlit green meadow.',
          'Glass office towers reflect soft morning sunlight.',
        ],
        0,
        'Close-up droplets of rain cover the glass surface against a blurred outdoor backdrop.',
      ),
      seeGap(
        'storm-window',
        'If it rains all afternoon, we will stay {{indoors}} and read.',
        'Heavy rain on the window is a classic reason to stay indoors.',
        'Inside a building rather than outside',
      ),
      seeOrder(
        'storm-window',
        'If it rains, I will take an umbrella.',
        'First conditional links a real condition (If it rains) with a future result (I will take...).',
      ),
    ],
  }),

  'b1-u3': lesson({
    id: 'b1-u3-visual',
    unitId: 'b1-u3',
    title: 'Look and describe: everyday actions',
    blurb: 'Match natural phrasal verbs and collocations to packing and cycling.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'moving-boxes',
        'What do you see in this image?',
        [
          'Someone packing a cardboard shipping box on a bright wooden table.',
          'Passengers looking out the windows of a crowded city bus.',
          'A musician tuning a violin before an empty concert hall.',
          'Wind turbines turning steadily across open farmland.',
        ],
        0,
        'A person handles a sealed brown cardboard box on a workspace beside wrapping paper and a laptop.',
      ),
      seeGap(
        'moving-boxes',
        'Remember to {{pack up}} the fragile items carefully before shipping.',
        'Pack up is a natural phrasal verb for putting things into boxes.',
        'Two-word phrasal verb meaning to put things into boxes or bags',
      ),
      seeOrder(
        'moving-boxes',
        'Please drop off the parcel today.',
        'Drop off means to deliver or leave something somewhere.',
      ),
      see(
        'bike-repair',
        'Which sentence best describes this image?',
        [
          'A close-up of road bicycle handlebars wrapped in red tape with brake levers.',
          'A long line of cars stopped in rush-hour highway traffic.',
          'An open suitcase filled with folded holiday clothes.',
          'A studio microphone set up in front of an audio mixer.',
        ],
        0,
        'The photo focuses on the curved handlebars and metal brake levers of a racing bicycle.',
      ),
      seeGap(
        'bike-repair',
        'Always check the {{brakes}} before you set off on a long ride.',
        'The brake levers on the handlebars slow and stop the bicycle safely.',
        'The parts of a bicycle or vehicle that make it slow down and stop',
      ),
      seeOrder(
        'bike-repair',
        'Check your bicycle before you set off.',
        'Set off means to begin a journey or ride.',
      ),
    ],
  }),

  'b1-u4': lesson({
    id: 'b1-u4-visual',
    unitId: 'b1-u4',
    title: 'Look and describe: modern technology',
    blurb: 'Use relative clauses and passives to describe laptops and hardware.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'coding-desk',
        'What do you see in this image?',
        [
          'A clean desk with an open laptop, eyeglasses, a phone and a potted plant.',
          'A sunny swimming pool with lane ropes and lounge chairs.',
          'Terraced green rice fields rising up a misty hillside.',
          'A wooden chessboard lined with ornate carved pieces.',
        ],
        0,
        'An open silver laptop sits between a red-potted plant, glasses and a smartphone on a bright desk.',
      ),
      seeGap(
        'coding-desk',
        'This is the laptop {{that}} I use for remote work every day.',
        'That (or which) introduces a relative clause describing an object.',
        'Relative pronoun used to refer to a thing like a laptop',
      ),
      seeOrder(
        'coding-desk',
        'The laptop that sits on the desk is new.',
        'The relative clause (that sits on the desk) follows the noun it describes (The laptop).',
      ),
      see(
        'robotics-workshop',
        'Which sentence best describes this image?',
        [
          'A detailed close-up of a computer motherboard with circuits and slots.',
          'A quiet restaurant table set for morning breakfast.',
          'Travelers rolling suitcases through a bright airport walkway.',
          'A city tram gliding down a snow-covered avenue at night.',
        ],
        0,
        'The image shows the intricate electronic circuits, gold heat sinks and memory slots of a motherboard.',
      ),
      seeGap(
        'robotics-workshop',
        'Thousands of tiny electronic {{circuits}} are built onto a modern motherboard.',
        'Electronic circuits carry signals across the computer hardware.',
        'Paths through which electric current flows inside a device',
      ),
      seeOrder(
        'robotics-workshop',
        'Computer parts are tested before shipping.',
        'Present simple passive: subject (Computer parts) + are + past participle (tested).',
      ),
    ],
  }),

  'b1-u5': lesson({
    id: 'b1-u5-visual',
    unitId: 'b1-u5',
    title: 'Look and describe: journeys and stays',
    blurb: 'Practise hotel and airport vocabulary with reported speech.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'hotel-reception',
        'What do you see in this image?',
        [
          'A warm-lit modern hotel lounge with seating areas and high ceilings.',
          'A construction worker wearing a hammer on his work belt.',
          'Raindrops sliding down a dark glass windowpane.',
          'Two people chopping fresh vegetables at a home kitchen counter.',
        ],
        0,
        'Warm lighting illuminates comfortable chairs, tall columns and the lounge space of a hotel.',
      ),
      seeGap(
        'hotel-reception',
        'The receptionist told us that our room was ready in the {{hotel}}.',
        'Guests check in and wait in the hotel lounge before going to their room.',
        'A building where travellers pay to stay overnight',
      ),
      seeOrder(
        'hotel-reception',
        'She said the lounge was very quiet.',
        'Reported speech shifts is to was after said.',
      ),
      see(
        'lost-luggage',
        'Which sentence best describes this image?',
        [
          'Two travelers with backpacks and rolling luggage walk through an airport terminal.',
          'Two joggers exercise across a sunny wooden bridge.',
          'A violinist rehearses alone on a theatre stage.',
          'Colleagues meet around a table with notebooks and iced drinks.',
        ],
        0,
        'The travelers head down a sunlit glass-walled airport walkway carrying backpacks and a wheeled suitcase.',
      ),
      seeGap(
        'lost-luggage',
        'They walked through the airport {{terminal}} looking for their gate.',
        'An airport terminal is the main building where passengers arrive and depart.',
        'The main airport building where passengers check in and board',
      ),
      seeOrder(
        'lost-luggage',
        'He told me their flight was delayed.',
        'Use told + object (me) before the reported clause.',
      ),
    ],
  }),

  // ── B2 ────────────────────────────────────────────────────────────────────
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

  'b2-u2': lesson({
    id: 'b2-u2-visual',
    unitId: 'b2-u2',
    title: 'Look and describe: deductions and regrets',
    blurb: 'Practise modals of deduction and wishes from everyday mishaps.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'missed-bus',
        'What do you see in this image?',
        [
          'Commuters seated and standing inside a busy bus looking out the windows.',
          'A lone hiker celebrating on top of a rocky mountain summit.',
          'Fresh chocolate donuts lined up on a shiny bakery tray.',
          'Tall glass skyscrapers towering into misty grey clouds.',
        ],
        0,
        'Passengers fill the seats and aisle of a commuter bus moving along its route.',
      ),
      seeGap(
        'missed-bus',
        'The bus is packed, so it {{must}} be rush hour.',
        'Must expresses strong certainty based on clear visual evidence.',
        'Modal verb expressing strong logical certainty',
      ),
      seeOrder(
        'missed-bus',
        'I wish I had left earlier.',
        'Use wish + past perfect (had left) to express regret about the past.',
      ),
      see(
        'locked-door',
        'Which sentence best describes this image?',
        [
          'A bunch of metal keys is inserted into the lock of a wooden front door.',
          'A speaker stands on stage gesturing toward clean-energy charts.',
          'A doctor reviews patient information on a tablet.',
          'Two people stir soup and chop vegetables in a sunny kitchen.',
        ],
        0,
        'The close-up shows house keys sitting directly inside the keyhole of a door.',
      ),
      seeGap(
        'locked-door',
        'Someone {{might}} have left their keys in the front door by mistake.',
        'Might have + past participle expresses a possibility about a past action.',
        'Modal verb expressing possibility (not certainty)',
      ),
      seeOrder(
        'locked-door',
        'She must have forgotten her keys.',
        'Must have + past participle (forgotten) states a strong deduction about the past.',
      ),
    ],
  }),

  'b2-u3': lesson({
    id: 'b2-u3-visual',
    unitId: 'b2-u3',
    title: 'Look and describe: urban transport',
    blurb: 'Contrast public transit with traffic congestion using linking words.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'green-city',
        'What do you see in this image?',
        [
          'A city tram travelling down a snowy street at night with glowing headlights.',
          'A sunny tropical shoreline with turquoise waves rolling in.',
          'A black acoustic guitar resting against a plain white wall.',
          'An open laptop next to a potted plant on a bright white desk.',
        ],
        0,
        'A red-and-white public tram moves steadily along urban rails despite falling snow.',
      ),
      seeGap(
        'green-city',
        'The tram keeps running reliably {{despite}} the heavy snow.',
        'Despite is followed directly by a noun phrase (the heavy snow).',
        'Linking preposition meaning “even with” or “in spite of”',
      ),
      seeOrder(
        'green-city',
        'Although it is snowing, the tram runs.',
        'Although introduces a contrasting clause (it is snowing) before the main clause.',
      ),
      see(
        'traffic-jam',
        'Which sentence best describes this image?',
        [
          'Rows of cars sit bumper to bumper in slow urban street traffic.',
          'Wind turbines spin quietly across wide green farmland.',
          'Carved wooden chess pieces stand in order on a board.',
          'Travelers relax in a warm-lit hotel lobby.',
        ],
        0,
        'Vehicles crowd multiple lanes of a city street with headlights illuminated in congestion.',
      ),
      seeGap(
        'traffic-jam',
        'Many commuters still drive alone; {{consequently}}, city roads become congested.',
        'Consequently links a cause to its direct result.',
        'Formal linking adverb meaning “as a result”',
      ),
      seeOrder(
        'traffic-jam',
        'Public transit reduces urban traffic congestion.',
        'Concise essay phrasing: subject (Public transit) + verb (reduces) + object (urban traffic congestion).',
      ),
    ],
  }),

  'b2-u4': lesson({
    id: 'b2-u4-visual',
    unitId: 'b2-u4',
    title: 'Look and describe: media and business',
    blurb: 'Describe broadcasting studios and team collaboration with sharp business English.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'news-studio',
        'What do you see in this image?',
        [
          'A studio condenser microphone mounted in front of a glowing audio console.',
          'A construction worker standing beside a wall with a hammer.',
          'Green terraced fields winding up a rural valley.',
          'Pedestrians holding colorful umbrellas across a rainy crosswalk.',
        ],
        0,
        'The close-up highlights a broadcast microphone suspended in a shock mount inside a recording studio.',
      ),
      seeGap(
        'news-studio',
        'The journalist checked the {{microphone}} before going live on air.',
        'A studio microphone captures clear speech for radio, podcasts and news broadcasts.',
        'A device that converts your voice into an audio signal',
      ),
      seeOrder(
        'news-studio',
        'The live broadcast starts in five minutes.',
        'Use present simple (starts) for fixed schedules like broadcasts.',
      ),
      see(
        'boardroom-deal',
        'Which sentence best describes this image?',
        [
          'Colleagues work together around a wooden table with notebooks and a laptop.',
          'A swimmer practises freestyle laps in a bright outdoor pool.',
          'A red bicycle leans beside a wooden park bench.',
          'Red and yellow medicine capsules lie inside a foil pack.',
        ],
        0,
        'Team members sit around a table reviewing notes alongside iced drinks and an open laptop.',
      ),
      seeGap(
        'boardroom-deal',
        'It was the strong teamwork that helped the {{project}} succeed.',
        'A cleft sentence (It was ... that ...) emphasizes the key reason for a project’s success.',
        'A planned piece of work with a specific goal and timeline',
      ),
      seeOrder(
        'boardroom-deal',
        'What matters most is clear communication.',
        'What-cleft structure puts strong emphasis on clear communication.',
      ),
    ],
  }),

  // ── C1 ────────────────────────────────────────────────────────────────────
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

  'c1-u2': lesson({
    id: 'c1-u2-visual',
    unitId: 'c1-u2',
    title: 'Look and describe: strategy and mastery',
    blurb: 'Connect nuanced idioms and word formation to chess and classical performance.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'chess-match',
        'What do you see in this image?',
        [
          'Ornate carved chess pieces arranged in a row across a wooden board.',
          'Travelers checking flight departures inside a crowded airport lounge.',
          'Bright fruit crates displayed beneath a striped market awning.',
          'Electronic memory slots mounted across a blue circuit board.',
        ],
        0,
        'Intricately sculpted dark chess pieces stand lined up along a polished wooden chessboard.',
      ),
      seeGap(
        'chess-match',
        'Careful {{strategic}} planning is essential before making a decisive move.',
        'Strategic is the adjective derived from the noun strategy.',
        'Adjective form of “strategy”',
      ),
      seeOrder(
        'chess-match',
        'Every move requires careful strategic foresight.',
        'Formal collocation: careful strategic foresight.',
      ),
      see(
        'orchestra-hall',
        'Which sentence best describes this image?',
        [
          'A violinist in formal attire performs on stage facing rows of red auditorium seats.',
          'A commuter checks their keys outside a wooden front door at dusk.',
          'Two friends unpack cardboard moving boxes in a bright studio.',
          'A runner paces steadily across a sunlit suspension bridge.',
        ],
        0,
        'Viewed from behind, a solo violinist plays under stage lights looking out over an empty red-seated hall.',
      ),
      seeGap(
        'orchestra-hall',
        'Years of disciplined {{rehearsal}} are needed to master a solo concerto.',
        'Rehearsal is the noun form of rehearse, used for practising a performance.',
        'A practice session before a public concert or play',
      ),
      seeOrder(
        'orchestra-hall',
        'Rarely does a solo rehearsal sound so effortless.',
        'Negative adverbial inversion: Rarely + auxiliary (does) + subject + base verb (sound).',
      ),
    ],
  }),

  'c1-u3': lesson({
    id: 'c1-u3-visual',
    unitId: 'c1-u3',
    title: 'Look and describe: energy and architecture',
    blurb: 'Use academic hedging and precise vocabulary for sustainability and urban design.',
    skill: 'language',
    minutes: 7,
    items: [
      see(
        'climate-research',
        'What do you see in this image?',
        [
          'Tall white wind turbines standing across wide green fields under a broad sky.',
          'Students researching quietly at long wooden tables in a library.',
          'Raindrops sliding down a blurred window during an evening storm.',
          'Passengers sitting along the aisle of a busy city bus.',
        ],
        0,
        'Several white wind turbines rise across flat green farmland to generate clean electricity.',
      ),
      seeGap(
        'climate-research',
        'The evidence suggests that wind farms can substantially reduce carbon {{emissions}}.',
        'Carbon emissions are the greenhouse gases released into the atmosphere.',
        'Gases or substances released into the air, especially from fuel',
      ),
      seeOrder(
        'climate-research',
        'Wind power appears to lower emissions substantially.',
        'Academic hedging with appears to softens a claim while keeping it precise.',
      ),
      see(
        'architecture-studio',
        'Which sentence best describes this image?',
        [
          'Modern glass-and-steel skyscrapers rising into pale mist viewed from below.',
          'A cozy breakfast table set with cereal, toast and orange juice.',
          'A road bicycle’s curved handlebars photographed against the sky.',
          'A busy downtown avenue filled with stopped cars at sunset.',
        ],
        0,
        'Looking straight upward, towering glass facades converge toward a misty sky.',
      ),
      seeGap(
        'architecture-studio',
        'High-density {{urban}} architecture can reduce commuting distances when paired with transit.',
        'Urban refers to cities and town design.',
        'Relating to a city or town rather than the countryside',
      ),
      seeOrder(
        'architecture-studio',
        'Contemporary skyscrapers reflect ambitious structural engineering.',
        'Formal academic noun phrases: Contemporary skyscrapers + ambitious structural engineering.',
      ),
    ],
  }),
};
