import type { RawPlace } from './types.ts';

// Google's text search always returns *something*: ask for "axe throwing in <small city>" and it
// hands back the closest bars. An activity with no real business behind it is better left out than
// filled with a poor match, so each search result has to look like the activity before it counts.
//
// A result looks right when its Google types include one of the activity's expected types, or its
// name contains one of the activity's keywords. When Google sent no types at all (the fake
// provider in dev and tests), we can't tell, so the result is kept.

interface Rule {
  /** Google place types (Places API New, "Table A") that fit this activity. */
  types: string[];
  /** Words that fit in a business name. Matched case-insensitively. */
  name: RegExp;
}

const RESTAURANT_TYPES = ['restaurant', 'food', 'meal_takeaway', 'cafe', 'bar', 'bar_and_grill', 'bakery', 'pub'];
const restaurantish = (extra: RegExp): Rule => ({ types: RESTAURANT_TYPES, name: extra });

const RULES: Record<string, Rule> = {
  'sunset-kayak-paddle': { types: ['marina', 'boat_rental_service', 'boat_tour_agency', 'sporting_goods_store'], name: /kayak|canoe|paddle|outfitter|boat|rental|marina|watersport|water sport|adventure/i },
  'trail-hike-to-a-scenic-overlook': { types: ['hiking_area', 'national_park', 'state_park', 'park', 'nature_preserve', 'tourist_attraction'], name: /trail|hike|hiking|overlook|preserve|park|greenbelt|canyon|mountain|summit|nature/i },
  'guided-bird-walk': { types: ['nature_preserve', 'wildlife_refuge', 'wildlife_park', 'national_park', 'state_park', 'park', 'hiking_area'], name: /preserve|nature|wildlife|bird|sanctuary|refuge|park|trail|wetland|audubon/i },
  'botanical-garden-afternoon': { types: ['botanical_garden', 'garden', 'park', 'arboretum'], name: /garden|botanic|arboretum|conservatory|gardens/i },
  'beach-or-lake-day': { types: ['beach', 'lake', 'park', 'state_park', 'national_park', 'marina'], name: /beach|lake|shore|reservoir|swim|cove|bay|river|park/i },
  'stargazing-night': { types: ['observatory', 'planetarium', 'science_museum', 'museum', 'park', 'state_park', 'national_park'], name: /observatory|planetarium|astronom|star|telescope|dark sky|science|space/i },
  'intro-bouldering-climbing-session': { types: ['gym', 'sports_complex', 'sports_activity_location', 'fitness_center'], name: /climb|boulder|rock|crag|vertical|wall|summit|gym/i },
  'city-bike-tour': { types: ['bicycle_store', 'tour_agency', 'travel_agency', 'tourist_attraction', 'sports_activity_location'], name: /bike|bicycle|cycl|tour|pedal|e-bike|ebike|rent/i },
  'drop-in-pickleball': { types: ['sports_complex', 'sports_club', 'athletic_field', 'playground', 'park', 'gym', 'fitness_center', 'community_center', 'sports_activity_location'], name: /pickleball|racquet|tennis|court|sports|rec |recreation|athletic|club|park|ymca|community/i },
  'run-club-social-run': { types: ['sporting_goods_store', 'sports_club', 'gym', 'fitness_center', 'park', 'athletic_field', 'sports_activity_location'], name: /run|running|runner|jog|track|club|marathon|sports|park|trail/i },
  'outdoor-yoga-class': { types: ['yoga_studio', 'wellness_center', 'gym', 'fitness_center', 'park', 'spa', 'sports_activity_location'], name: /yoga|pilates|wellness|studio|mindful|flow|park|garden|barre/i },
  'catch-a-local-pro-or-college-game': { types: ['stadium', 'arena', 'sports_complex', 'athletic_field', 'sports_club'], name: /stadium|arena|field|park|coliseum|center|ballpark|ball park|speedway|sports|dome|baseball|football|soccer|hockey|basketball/i },
  'driving-range-tech-golf-lounge': { types: ['golf_course', 'driving_range', 'sports_complex', 'sports_activity_location'], name: /golf|driving range|topgolf|swing|tee|links|range|simulator/i },
  'axe-throwing': { types: ['sports_activity_location', 'amusement_center', 'event_venue'], name: /axe|hatchet|lumber|throwing|throw|viking|timber|knife/i },
  'neighborhood-food-tour': { types: ['tour_agency', 'travel_agency', 'tourist_attraction', 'food_court'], name: /food tour|tour|taste|tasting|crawl|walk|culinary|eat|bite|delicious/i },
  'try-a-top-rated-new-restaurant': restaurantish(/restaurant|kitchen|grill|bistro|eatery|cafe|diner|tavern|house|bar|table|brasserie|taqueria|trattoria|steak|sushi|pizza/i),
  'signature-local-cuisine-spot': restaurantish(/restaurant|kitchen|grill|bistro|eatery|cafe|diner|tavern|house|barbecue|bbq|smokehouse|taqueria|tex-mex|pizza|cheesesteak|creole|cajun|seafood|chicken|tacos|food/i),
  'food-truck-park-crawl': { types: ['food_court', 'restaurant', 'food', 'park', 'event_venue', 'market', 'meal_takeaway'], name: /food truck|truck|trailer|food park|court|yard|eatery|market|hall|garden|lot/i },
  'weekend-brunch-spot': restaurantish(/brunch|breakfast|cafe|bakery|diner|kitchen|eggs|pancake|waffle|mimosa|bistro|restaurant|grill/i),
  'hands-on-cooking-class': { types: ['cooking_school', 'school', 'store', 'kitchen_supply_store', 'restaurant', 'event_venue', 'community_center'], name: /cook|culinary|kitchen|class|school|chef|bak|workshop|taste|academy/i },
  'specialty-coffee-crawl': { types: ['coffee_shop', 'cafe', 'coffee_roasteries', 'coffee_roaster', 'bakery'], name: /coffee|cafe|café|espresso|roast|brew|bean|tea|latte|cup|grind/i },
  'dessert-hunt': { types: ['dessert_shop', 'dessert_restaurant', 'ice_cream_shop', 'bakery', 'candy_store', 'chocolate_shop', 'cafe', 'confectionery', 'donut_shop'], name: /dessert|ice cream|gelato|cream|bakery|cake|sweet|donut|doughnut|cookie|chocolate|candy|pastry|frozen|creamery|custard|sundae|treat|bake/i },
  'brewery-or-winery-tasting': { types: ['brewery', 'brewpub', 'winery', 'wine_bar', 'bar', 'pub', 'distillery', 'liquor_store', 'tasting_room', 'cidery'], name: /brew|winery|wine|vineyard|taproom|tap room|cider|distill|ale|beer|tasting|cellar|meadery/i },
  'craft-cocktail-bar-night': { types: ['bar', 'cocktail_bar', 'night_club', 'wine_bar', 'lounge_bar', 'speakeasy', 'pub', 'bar_and_grill'], name: /cocktail|bar|lounge|speakeasy|tavern|spirits|mixology|social|room|drinks/i },
  'bar-trivia-night': { types: ['bar', 'pub', 'bar_and_grill', 'brewery', 'brewpub', 'sports_bar', 'night_club', 'restaurant'], name: /trivia|bar|pub|tavern|taproom|brew|grill|lounge|saloon|social|sports/i },
  'live-music-at-a-small-venue': { types: ['live_music_venue', 'concert_hall', 'night_club', 'bar', 'performing_arts_theater', 'event_venue', 'amphitheatre', 'auditorium'], name: /music|live|venue|hall|club|stage|theat|room|saloon|ballroom|honky|lounge|opry|amphitheat/i },
  'symphony-chamber-or-jazz-night': { types: ['concert_hall', 'performing_arts_theater', 'auditorium', 'opera_house', 'cultural_center', 'event_venue', 'live_music_venue'], name: /symphony|orchestra|philharmonic|chamber|jazz|opera|concert|hall|music|chorale|ensemble|performing arts|auditorium/i },
  'indie-or-repertory-cinema': { types: ['movie_theater'], name: /cinema|theat|film|movie|picture|screen|drafthouse|alamo|indie|pictures|cine/i },
  'drive-in-or-outdoor-movie': { types: ['movie_theater', 'park', 'amphitheatre', 'event_venue'], name: /drive-in|drive in|outdoor|movie|cinema|film|screen|park|picture/i },
  'local-theater-production': { types: ['performing_arts_theater', 'theater', 'auditorium', 'cultural_center', 'event_venue', 'opera_house'], name: /theat|playhouse|stage|players|repertory|rep |drama|performing|company|playwright|auditorium|show/i },
  'stand-up-comedy-show': { types: ['comedy_club', 'night_club', 'bar', 'performing_arts_theater', 'event_venue'], name: /comedy|laugh|improv|funny|stand-up|standup|giggle|punchline|club/i },
  'history-museum-deep-dive': { types: ['history_museum', 'museum', 'historical_landmark', 'historical_place', 'cultural_landmark', 'monument'], name: /history|historic|museum|heritage|historical|society|archive|landmark|fort|center/i },
  'historic-walking-tour': { types: ['tour_agency', 'tourist_attraction', 'historical_landmark', 'historical_place', 'travel_agency', 'museum', 'cultural_landmark'], name: /tour|walk|histor|ghost|heritage|district|landmark|trail|society|museum|downtown/i },
  'military-history-site': { types: ['military_base', 'museum', 'history_museum', 'historical_landmark', 'monument', 'memorial', 'cemetery', 'tourist_attraction'], name: /military|war|veteran|army|navy|air force|marine|fort|battle|memorial|armed forces|museum|aviation|aircraft|uss /i },
  'gallery-night-art-walk': { types: ['art_gallery', 'art_studio', 'museum', 'cultural_center', 'cultural_landmark'], name: /gallery|art|studio|artist|exhibit|fine art|contemporary|collective/i },
  'art-museum-afternoon': { types: ['art_museum', 'museum', 'art_gallery', 'cultural_center', 'cultural_landmark'], name: /art|museum|gallery|contemporary|fine arts|modern|sculpture/i },
  'pottery-wheel-class': { types: ['art_studio', 'school', 'store', 'art_gallery', 'community_center', 'craft_store'], name: /pottery|ceramic|clay|kiln|studio|craft|art|wheel|glaze|workshop|maker/i },
  'farmers-or-makers-market': { types: ['farmers_market', 'market', 'food_court', 'park', 'event_venue', 'grocery_store', 'supermarket', 'shopping_mall', 'garden_center'], name: /market|farm|maker|bazaar|fair|co-op|coop|produce|harvest|green|garden/i },
  'vintage-and-record-shop-crawl': { types: ['clothing_store', 'second_hand_store', 'thrift_store', 'antique_store', 'record_store', 'music_store', 'book_store', 'store', 'shopping_mall'], name: /vintage|thrift|antique|record|vinyl|retro|resale|second|consign|flea|used|swap|resale|trading|music/i },
  'spa-or-float-tank-session': { types: ['spa', 'day_spa', 'massage', 'massage_spa', 'wellness_center', 'sauna', 'beauty_salon', 'health'], name: /spa|float|massage|sauna|wellness|relax|retreat|bath|salt|restore|body|aesthetic|serenity|zen|hydro/i },
  'escape-room': { types: ['amusement_center', 'sports_activity_location', 'event_venue', 'tourist_attraction'], name: /escape|puzzle|mystery|room|riddle|locked|enigma|key|clue|quest|adventure|trap|mission|panic|mastermind/i },
  'retro-bowling-and-arcade': { types: ['bowling_alley', 'video_arcade', 'amusement_center', 'amusement_park', 'sports_complex', 'night_club'], name: /bowl|arcade|lanes|game|alley|pinball|fun|dave|entertainment|play|strike|spare|cosmic|amusement/i },
  'volunteer-shift': { types: ['volunteer_center', 'non_profit_organization', 'charity', 'community_center', 'food_bank', 'animal_shelter', 'social_services_organization', 'place_of_worship', 'park', 'school'], name: /volunteer|food bank|shelter|habitat|charity|nonprofit|non-profit|mission|community|humane|rescue|pantry|service|goodwill|salvation|united way|cleanup|conservancy|foundation/i },
  'beginner-dance-lesson': { types: ['dance_school', 'dance_hall', 'school', 'gym', 'fitness_center', 'night_club', 'performing_arts_theater', 'sports_activity_location', 'studio'], name: /dance|ballroom|salsa|swing|tango|studio|latin|ballet|two-step|two step|honky|academy|arthur murray/i },
};

/** Does this search result look like the activity it was found for? */
export function looksLikeActivity(templateId: string, place: Pick<RawPlace, 'name' | 'types'>): boolean {
  const rule = RULES[templateId];
  if (!rule) return true; // a template added later, with no rule yet: don't drop its results
  if (!place.types.length) return true; // no type data to judge by
  if (place.types.some((t) => rule.types.includes(t))) return true;
  return rule.name.test(place.name);
}

export const RULE_TEMPLATE_IDS = Object.keys(RULES);
