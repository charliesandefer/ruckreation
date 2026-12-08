// Search terms in the catalog written like "[regional specialty, e.g. barbecue]" are
// placeholders to localize per city. Everything else is used as written.
const SPECIALTY_BY_AREA: Record<string, string> = {
  'austin-tx': 'barbecue',
  'houston-tx': 'tex-mex',
  'san-antonio-tx': 'tex-mex',
  'dallas-tx': 'barbecue',
  'chicago-il': 'deep dish pizza',
  'philadelphia-pa': 'cheesesteak',
  'new-york-city-ny': 'pizza slice',
  'new-orleans-la': 'creole cajun restaurant',
  'kansas-city-mo': 'barbecue',
  'memphis-tn': 'barbecue',
  'nashville-tn': 'hot chicken',
  'charleston-sc': 'lowcountry restaurant',
  'seattle-wa': 'seafood',
  'portland-me': 'lobster roll',
  'boston-ma': 'seafood chowder',
  'detroit-mi': 'detroit style pizza',
  'denver-co': 'green chile',
  'albuquerque-nm': 'new mexican food',
  'los-angeles-ca': 'tacos',
  'san-francisco-ca': 'sourdough seafood',
};
const DEFAULT_SPECIALTY = 'popular local restaurant';

export function resolveSearchTerm(term: string, areaKey: string): string {
  return /^\[.*\]$/.test(term.trim()) ? (SPECIALTY_BY_AREA[areaKey] ?? DEFAULT_SPECIALTY) : term;
}
