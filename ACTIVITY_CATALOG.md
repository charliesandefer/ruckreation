# Ruckreation — starting activity catalog

A fixed set of activity templates, each mapped to preference categories (from
the onboarding list), a typical cost tier ($ = free/under $15 per person,
$$ = $15–35, $$$ = $35–75, $$$$ = $75+), and a Google Places search term to
resolve against each city. Use this as the seed catalog — add, rename, or
split entries as needed, but keep the category mapping and search term for
each so the Places-ingestion stage can use it directly.

| Activity | Categories | Cost | Google Places search term |
|---|---|---|---|
| Sunset kayak paddle | outdoor adventure, nature & parks | $$ | kayak rentals |
| Trail hike to a scenic overlook | nature & parks, fitness | $ | hiking trails |
| Guided bird walk | nature & parks, classes/workshops | $ | nature preserve |
| Botanical garden afternoon | nature & parks, art & galleries | $ | botanical garden |
| Beach or lake day | nature & parks, outdoor adventure, family/games | $ | beach |
| Stargazing night | nature & parks, classes/workshops | $ | observatory |
| Intro bouldering/climbing session | fitness, outdoor adventure, classes/workshops | $$ | climbing gym |
| City bike tour | outdoor adventure, history & museums, fitness | $$ | bike tours |
| Drop-in pickleball | sports (participating), fitness | $ | pickleball courts |
| Run club social run | fitness, bars & nightlife | $ | running club |
| Outdoor yoga class | fitness, spa & wellness, nature & parks | $ | outdoor yoga |
| Catch a local pro or college game | sports (spectating), bars & nightlife | $$$ | sports stadium |
| Driving range / tech golf lounge | sports (participating), bars & nightlife, family/games | $$ | driving range |
| Axe throwing | sports (participating), bars & nightlife, family/games | $$ | axe throwing |
| Neighborhood food tour | restaurants, history & museums | $$$ | food tours |
| Try a top-rated new restaurant | restaurants | $$$ | new restaurants |
| Signature local cuisine spot | restaurants | $$ | [regional specialty, e.g. barbecue] |
| Food truck park crawl | restaurants, bars & nightlife, family/games | $ | food truck park |
| Weekend brunch spot | restaurants, coffee & dessert | $$ | brunch |
| Hands-on cooking class | classes/workshops, restaurants | $$$ | cooking classes |
| Specialty coffee crawl | coffee & dessert | $ | specialty coffee |
| Dessert hunt | coffee & dessert, family/games | $ | dessert shop |
| Brewery or winery tasting | bars & nightlife, restaurants | $$ | brewery tasting room |
| Craft cocktail bar night | bars & nightlife | $$$ | cocktail bar |
| Bar trivia night | bars & nightlife, family/games | $ | trivia night |
| Live music at a small venue | live music, bars & nightlife | $$ | live music venue |
| Symphony, chamber, or jazz night | live music, art & galleries | $$$ | symphony orchestra |
| Indie or repertory cinema | movies & theater | $ | independent movie theater |
| Drive-in or outdoor movie | movies & theater, family/games, nature & parks | $ | outdoor movie |
| Local theater production | movies & theater, art & galleries | $$ | theater |
| Stand-up comedy show | movies & theater, bars & nightlife | $$ | comedy club |
| History museum deep dive | history & museums | $ | history museum |
| Historic walking tour | history & museums, outdoor adventure | $ | walking tours |
| Military history site | history & museums | $ | military museum |
| Gallery night / art walk | art & galleries, bars & nightlife | $ | art galleries |
| Art museum afternoon | art & galleries, history & museums | $ | art museum |
| Pottery wheel class | art & galleries, classes/workshops | $$$ | pottery class |
| Farmers or makers market | shopping & markets, restaurants, family/games | $ | farmers market |
| Vintage and record shop crawl | shopping & markets, live music | $ | vintage store |
| Spa or float tank session | spa & wellness | $$$ | day spa |
| Escape room | family/games, classes/workshops | $$ | escape room |
| Retro bowling and arcade | family/games, bars & nightlife | $$ | bowling alley |
| Volunteer shift | family/games, classes/workshops | $ | volunteer opportunities |
| Beginner dance lesson | classes/workshops, live music, bars & nightlife | $$ | dance lessons |

Notes for whoever builds the ingestion stage:
- "Signature local cuisine spot" is intentionally generic — swap in whatever
  the city is actually known for (barbecue, deep-dish, cheesesteaks, etc.) if
  you want to localize search terms per city rather than using one fixed term
  everywhere.
- Keep template IDs stable once chosen; the matching algorithm's "learned
  preference" logic keys off of them across a user's rating history.
