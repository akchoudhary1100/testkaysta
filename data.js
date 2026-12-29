/* ==========================================================================
   KAYSTA — Catalog Data (Destinations, Properties, Deals, Services, Footer)
   All prices stored in base INR; converted dynamically by active currency.
   ========================================================================== */

const CURRENCIES = {
  INR: { code: 'INR', symbol: '₹', rate: 1, label: 'Indian rupee' },
  USD: { code: 'USD', symbol: '$', rate: 0.012, label: 'U.S. dollar' },
  EUR: { code: 'EUR', symbol: '€', rate: 0.011, label: 'Euro' },
  GBP: { code: 'GBP', symbol: '£', rate: 0.0094, label: 'Pound sterling' },
  AED: { code: 'AED', symbol: 'AED ', rate: 0.044, label: 'U.A.E. dirham' },
  SGD: { code: 'SGD', symbol: 'S$', rate: 0.016, label: 'Singapore dollar' },
};

const LANGUAGES = [
  { code: 'en-gb', flag: '🇬🇧', label: 'English (UK)' },
  { code: 'en-us', flag: '🇺🇸', label: 'English (US)' },
  { code: 'hi', flag: '🇮🇳', label: 'हिन्दी' },
  { code: 'es', flag: '🇪🇸', label: 'Español' },
  { code: 'fr', flag: '🇫🇷', label: 'Français' },
  { code: 'de', flag: '🇩🇪', label: 'Deutsch' },
  { code: 'ar', flag: '🇦🇪', label: 'العربية' },
  { code: 'ja', flag: '🇯🇵', label: '日本語' },
];

const DESTINATIONS = [
  { id: 'new-delhi', name: 'New Delhi', country: 'India', flag: '🇮🇳', properties: '4,621 properties', img: 'assets/new-delhi.jpg', category: ['city', 'romance'], distance: 'Capital hub' },
  { id: 'goa', name: 'Goa', country: 'India', flag: '🇮🇳', properties: '5,890 properties', img: 'assets/goa.jpg', category: ['beach', 'relax', 'romance'], distance: 'Coastal paradise' },
  { id: 'mumbai', name: 'Mumbai', country: 'India', flag: '🇮🇳', properties: '2,314 properties', img: 'assets/mumbai.jpg', category: ['city', 'beach'], distance: 'Financial capital' },
  { id: 'jaipur', name: 'Jaipur', country: 'India', flag: '🇮🇳', properties: '1,942 properties', img: 'assets/jaipur.jpg', category: ['city', 'romance'], distance: 'Pink City heritage' },
  { id: 'dubai', name: 'Dubai', country: 'United Arab Emirates', flag: '🇦🇪', properties: '6,218 properties', img: 'assets/dubai.jpg', category: ['city', 'beach', 'relax'], distance: 'Iconic skyline' },
  { id: 'udaipur', name: 'Udaipur', country: 'India', flag: '🇮🇳', properties: '1,215 properties', img: 'assets/udaipur.jpg', category: ['romance', 'relax'], distance: 'City of Lakes' },
  { id: 'kerala', name: 'Alleppey & Kerala', country: 'India', flag: '🇮🇳', properties: '3,410 properties', img: 'assets/kerala.jpg', category: ['outdoors', 'relax', 'beach'], distance: 'Serene backwaters' },
  { id: 'paris', name: 'Paris', country: 'France', flag: '🇫🇷', properties: '7,845 properties', img: 'assets/paris.jpg', category: ['city', 'romance'], distance: 'City of Light' },
  { id: 'manali', name: 'Manali', country: 'India', flag: '🇮🇳', properties: '1,780 properties', img: 'assets/cabin.jpg', category: ['outdoors', 'relax'], distance: 'Himalayan retreat' },
  { id: 'lonavala', name: 'Lonavala', country: 'India', flag: '🇮🇳', properties: '985 properties', img: 'assets/villa.jpg', category: ['outdoors', 'relax'], distance: 'Misty hill station' },
];

const PROPERTY_TYPES = [
  { id: 'Hotel', name: 'Hotels', count: '1,245,890 hotels', img: 'assets/hotel.jpg' },
  { id: 'Apartment', name: 'Apartments', count: '986,420 apartments', img: 'assets/apartment.jpg' },
  { id: 'Resort', name: 'Resorts', count: '21,340 resorts', img: 'assets/resort.jpg' },
  { id: 'Villa', name: 'Villas', count: '612,080 villas', img: 'assets/villa.jpg' },
  { id: 'Cabin', name: 'Cabins', count: '44,912 cabins', img: 'assets/cabin.jpg' },
  { id: 'Houseboat', name: 'Unique stays', count: '18,220 unique stays', img: 'assets/kerala.jpg' },
];

const TRENDING_TOP = ['new-delhi', 'goa'];
const TRENDING_BOTTOM = ['mumbai', 'jaipur', 'dubai'];

/* All removed demo/testing hotel listings have been cleared.
   Genuine approved partner properties load dynamically from SQLite via /api/public/properties. */
const PROPERTIES = [
  {
    id: 'k-10',
    name: 'Maison Seine Riverfront Boutique',
    city: 'Paris',
    destId: 'paris',
    area: '7th arr., Eiffel Quarter',
    distance: '0.6 km from Eiffel Tower',
    type: 'Hotel',
    stars: 5,
    score: 9.4,
    scoreLabel: 'Superb',
    reviews: 2104,
    genius: true,
    dealBadge: 'Limited-time Deal',
    freeCancel: true,
    noPrepay: true,
    breakfast: true,
    price: 24800,
    oldPrice: 31500,
    nightsLabel: '2 nights',
    taxes: 2976,
    roomsLeft: 2,
    homeGuestLove: false,
    weekendDeal: false,
    img: 'assets/paris.jpg',
    gallery: ['assets/paris.jpg', 'assets/hotel.jpg', 'assets/apartment.jpg', 'assets/dubai.jpg', 'assets/offer-resort.jpg'],
    roomName: 'Classic Parisian Eiffel Balcony Room',
    roomMeta: '1 king bed • 34 m² • Iron balcony • Breakfast',
    description: 'An intimate Haussmann townhouse perched steps from the Seine. Sip morning espresso beside tall French windows overlooking the Eiffel Tower, followed by artisanal pastries in the sunlit winter garden.',
    amenities: ['Eiffel Tower view', 'Free WiFi', 'Breakfast included', 'Airport shuttle', 'Bar & patisserie', '24-hour concierge'],
    rooms: [
      { id: 'r1', name: 'Classic Parisian Eiffel Balcony Room', guests: 2, bed: '1 king bed', perks: 'Free cancellation • Breakfast included', price: 24800 },
    ],
  },
];

const DEST_LINK_TABS = {
  Cities: [
    ['New Delhi hotels', '4,621 properties'], ['Goa resorts', '5,890 properties'], ['Mumbai hotels', '2,314 properties'],
    ['Jaipur havelis', '1,942 properties'], ['Udaipur hotels', '1,215 properties'], ['Dubai apartments', '6,218 properties'],
    ['Paris hotels', '7,845 properties'], ['Manali cabins', '1,780 properties'], ['Alleppey stays', '3,410 properties'],
    ['Lonavala villas', '985 properties'], ['Bengaluru hotels', '3,120 properties'], ['Chennai hotels', '1,640 properties'],
    ['Kochi stays', '1,490 properties'], ['Agra hotels', '890 properties'], ['Shimla resorts', '1,340 properties'],
  ],
  Regions: [
    ['North Goa', '3,140 properties'], ['South Goa', '2,750 properties'], ['Rajasthan', '6,820 properties'],
    ['Kerala', '8,410 properties'], ['Himachal Pradesh', '5,290 properties'], ['Uttarakhand', '4,890 properties'],
    ['Maharashtra', '7,120 properties'], ['Tamil Nadu', '5,410 properties'], ['Dubai Emirate', '6,500 properties'],
    ['Île-de-France', '9,210 properties'], ['Coorg', '1,180 properties'], ['Ladakh', '640 properties'],
    ['Sikkim', '720 properties'], ['Andaman Islands', '430 properties'], ['Meghalaya', '510 properties'],
  ],
  'Places to stay': [
    ['Beachfront resorts', '21,340 stays'], ['Private pool villas', '612,080 stays'], ['Boutique hotels', '184,210 stays'],
    ['Serviced apartments', '986,420 stays'], ['Mountain chalets', '44,912 stays'], ['Houseboats', '4,210 stays'],
    ['Heritage havelis', '2,890 stays'], ['Eco glamping', '19,430 stays'], ['Family homestays', '320,100 stays'],
    ['Pet-friendly stays', '412,600 stays'], ['Luxury 5-star hotels', '38,900 stays'], ['Airport transit hotels', '15,400 stays'],
    ['Couple retreats', '142,800 stays'], ['Workation studios', '98,400 stays'], ['Budget hostels', '54,300 stays'],
  ],
  Landmarks: [
    ['India Gate, Delhi', '1,420 hotels nearby'], ['Hawa Mahal, Jaipur', '980 hotels nearby'], ['Marine Drive, Mumbai', '612 hotels nearby'],
    ['Lake Pichola, Udaipur', '540 hotels nearby'], ['Baga Beach, Goa', '1,820 hotels nearby'], ['Dubai Marina', '1,340 hotels nearby'],
    ['Eiffel Tower, Paris', '2,180 hotels nearby'], ['Taj Mahal, Agra', '710 hotels nearby'], ['Mall Road, Manali', '890 hotels nearby'],
    ['Gateway of India', '460 hotels nearby'], ['Burj Khalifa', '1,650 hotels nearby'], ['Alleppey Boat Jetty', '510 hotels nearby'],
    ['Candolim Beach', '1,120 hotels nearby'], ['Tiger Point, Lonavala', '390 hotels nearby'], ['City Palace, Jaipur', '840 hotels nearby'],
  ],
};

const VERTICAL_CONTENT = {
  flights: {
    title: 'Compare and book cheap flights',
    subtitle: 'Easily search and book flexible domestic and international flights with KAYSTA.',
    cards: [
      { title: 'New Delhi → Goa', desc: 'Non-stop • 2h 30m • IndiGo / Air India Express', price: 4299, img: 'assets/goa.jpg', badge: 'Best deal' },
      { title: 'Mumbai → Dubai', desc: 'Non-stop • 3h 25m • Emirates / Air India', price: 11850, img: 'assets/dubai.jpg', badge: 'Trending' },
      { title: 'New Delhi → Paris', desc: 'Direct • 9h 10m • Air France / Vistara', price: 44900, img: 'assets/paris.jpg', badge: 'Flexible ticket' },
    ],
  },
  packages: {
    title: 'Book Flight + Hotel and save up to 25%',
    subtitle: 'Bundle your flights and stays in one effortless booking with KAYSTA.',
    cards: [
      { title: 'Goa Beach Escape (4 nights)', desc: 'Return flights + beachfront stay + breakfast', price: 21900, img: 'assets/offer-resort.jpg', badge: 'Save 22%' },
      { title: 'Jaipur Royal Weekend (3 nights)', desc: 'Return flights + heritage boutique stay', price: 13400, img: 'assets/jaipur.jpg', badge: 'Save 18%' },
      { title: 'Dubai Skyline Getaway (5 nights)', desc: 'Return flights + luxury marina-view suite', price: 54800, img: 'assets/dubai.jpg', badge: 'Save 25%' },
    ],
  },
  cars: {
    title: 'Car hire for any kind of trip',
    subtitle: 'Great cars at great prices from the biggest rental brands with free cancellation.',
    cards: [
      { title: 'Compact Hatchbacks', desc: 'Ideal for city drives • Unlimited mileage • Free cancel', price: 1850, img: 'assets/mumbai.jpg', badge: 'Most popular' },
      { title: 'Family SUVs', desc: 'Room for 5–7 guests + luggage • Automatic available', price: 3650, img: 'assets/cabin.jpg', badge: 'Free cancellation' },
      { title: 'Luxury Convertibles', desc: 'Perfect for coastal Goa & Dubai boulevards', price: 8900, img: 'assets/dubai.jpg', badge: 'Top rated' },
    ],
  },
  attractions: {
    title: 'Attractions, activities and experiences',
    subtitle: 'Discover new attractions and experiences to match your interests and travel style.',
    cards: [
      { title: 'Sunset Houseboat Cruise, Alleppey', desc: '4-hour private backwater tour with Malabar tea', price: 2400, img: 'assets/kerala.jpg', badge: 'Free cancel' },
      { title: 'Old Jaipur Heritage & Fort Walk', desc: 'Guided entry to Hawa Mahal, Amber Fort & bazaars', price: 1150, img: 'assets/jaipur.jpg', badge: 'Bestseller' },
      { title: 'Eiffel Tower Summit & Seine Cruise', desc: 'Skip-the-line priority entry + evening river cruise', price: 6850, img: 'assets/paris.jpg', badge: 'Instant ticket' },
    ],
  },
  taxis: {
    title: 'Book your airport taxi',
    subtitle: 'Easy airport transfers to and from your accommodation. Free cancellation up to 24 hours before.',
    cards: [
      { title: 'Standard Sedan (up to 3 passengers)', desc: 'Meet & greet • Flight tracking • Fixed price', price: 1290, img: 'assets/new-delhi.jpg', badge: 'Fixed fare' },
      { title: 'Executive MPV (up to 6 passengers)', desc: 'Extra luggage space • Door-to-door service', price: 2190, img: 'assets/mumbai.jpg', badge: 'Free wait time' },
      { title: 'Private Coastal Chauffeur', desc: 'Goa & Udaipur airport transfers in AC SUV', price: 2750, img: 'assets/udaipur.jpg', badge: '24/7 support' },
    ],
  },
};

const FOOTER_COLUMNS = [
  {
    heading: 'Support',
    links: ['Coronavirus (COVID-19) FAQs', 'Manage your trips', 'Contact Customer Service', 'Safety Resource Centre'],
  },
  {
    heading: 'Discover',
    links: ['Genius loyalty programme', 'Seasonal and holiday deals', 'Travel articles', 'KAYSTA for Business', 'Traveller Review Awards', 'Car rental', 'Flight finder', 'Restaurant reservations'],
  },
  {
    heading: 'Terms and settings',
    links: ['Privacy & cookies', 'Terms & conditions', 'Grievance officer', 'Modern Slavery Statement', 'Human Rights Statement'],
  },
  {
    heading: 'Partners',
    links: ['Extranet login', 'Partner help', 'List your property', 'Become an affiliate'],
  },
  {
    heading: 'About',
    links: ['About KAYSTA', 'How We Work', 'Sustainability', 'Press centre', 'Careers', 'Investor relations', 'Corporate contact'],
  },
];
