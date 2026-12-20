# Sutrula

Sutrula is a mobile-friendly travel journal for planning trips and recording the places you visited. The agreed product scope is in [REQUIREMENTS.md](REQUIREMENTS.md).

**Live app:** [sutrula.onrender.com](https://sutrula.onrender.com/)

## Current app

The deployed React, TypeScript, and Ionic app is in [web](web). It uses Supabase for Google sign-in, email and password accounts, email confirmation, password reset, and private trip data. After signing in, create a trip with a name, destination, and date range, then plan its itinerary by day. You can add, edit, reorder, and remove items. Editing a time can shift subsequent timed items while respecting fixed-time activities.

Each place has an **Open in Google Maps** link. Existing Google Place IDs open the linked place when available. Other links search for the place name and trip destination, so the result may need to be selected in Google Maps. The hosted app does not use an embedded map or place-search API.

Trip owners can create a read-only sharing link from the trip page. Anyone with the link can view the itinerary and planning notes without signing in. The owner can turn sharing off. Trip review, a journal, and photo uploads remain planned for the current app.

The app is hosted as a Render static site with a hosted Supabase project. The public GitHub repository is deployed manually from Render. The site uses the Supabase publishable key, which is intended for client-side use. Keep service-role keys, database passwords, and OAuth client secrets out of the repository and browser code.

The trip insert supplies only the trip fields. Postgres sets the owner from the signed-in user and applies row-level security to private trip data. The [migrations](supabase/migrations) define the access rules, itinerary operations, and sharing functions.

### Run the web app locally

On Apple silicon, Supabase CLI 3.6.0 can run the local backend with its native runtime. Use a runtime directory whose path contains no spaces.

```sh
export SUPABASE_HOME=/private/tmp/sutrula-supabase-data
npx --yes --package=supabase@3.6.0 supabase start --runtime native
npx --yes --package=supabase@3.6.0 supabase status
```

Copy [web/.env.example](web/.env.example) to `web/.env.local` and fill in the local API URL and publishable key from the status output. Then start the web app.

```sh
npm --prefix web ci
npm --prefix web run dev
```

Open [Sutrula](http://localhost:5173) and sign up. Open the account confirmation email in the Mailpit inbox listed by `supabase status`. The same inbox receives password-reset messages. Run TypeScript checks and a production build with `npm --prefix web run build`.

### Configure Google sign-in

Sutrula uses the Supabase Auth OAuth flow for Google. The browser requests a sign-in URL, and Supabase verifies Google's callback and creates the application session. A Google OAuth web client is needed for this developer environment.

1. Open the [Google Auth Platform](https://console.cloud.google.com/auth/overview) in the Google Cloud project for Sutrula. Set the app name to Sutrula, configure the external testing audience and add your Google account as a test user.
2. Under Clients, create a **Web application** OAuth client. Set the authorized JavaScript origin to `http://localhost:5173` (and `http://127.0.0.1:5173` when using that origin).
3. For the authorized redirect URI, append `/auth/v1/callback` to the exact value of `VITE_SUPABASE_URL` in `web/.env.local`. The local Supabase stack allocates its API port when it is created.
4. Copy [supabase/.env.example](supabase/.env.example) to `supabase/.env.local`, then fill in the client's ID and secret. This file is ignored by Git. The client secret belongs in the Supabase environment.
5. Restart the existing local stack and open Sutrula. Choose **Sign in with Google**.

```sh
export SUPABASE_HOME=/private/tmp/sutrula-supabase-data
npx --yes --package=supabase@3.6.0 supabase stop
npx --yes --package=supabase@3.6.0 supabase start --runtime native --preparation on-demand
```

For a hosted Supabase project, use its own callback URL and enable Google in the project's Authentication provider settings. See [Supabase's Google sign-in guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-google).

### Optional local place search and itinerary maps

The code retains optional Google Places and Maps support for local prototyping. Obtain a [Google Maps Demo Key](https://developers.google.com/maps/documentation/javascript/demo-key), keep it in `web/.env.local` as `VITE_GOOGLE_MAPS_API_KEY`, and use `VITE_GOOGLE_MAPS_MAP_ID=DEMO_MAP_ID`. Restart Vite after changing the environment. The deployed app uses Google Maps links without an API key. A production embedded-map integration would need its own suitable configuration.

In a trip, edit a place item and choose **Search Google Places** to link it to a search result. Sutrula saves the Google Place ID and the user's itinerary title. The map retrieves the location for the selected day or the entire trip when opened. Manual activities and unlinked places stay in the itinerary.

## Earlier prototype

The original SQLite prototype is a separate, earlier implementation. Its journal, maps, and sharing features described below are separate from the deployed app. It runs from the repository root. Use Node.js 22.13 or newer.

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). The signed-out home page has fictional sample trips. Select **New trip** to create an account and start your own itinerary.

1. Search for a place, select it, and choose an itinerary date. You can also drop a pin or enter coordinates manually.
2. Open **Trip review** to check off visited places and add unplanned stops.
3. Select **Create journal**. Edit notes and upload photos from the journal.
4. Select **Share journal** to create a read-only link. Anyone with the link can view the journal without an account. **Turn off sharing** revokes that link and access to its photos.

### Hosting the prototype

Deploy the Node server behind HTTPS and put the database on a persistent volume. A link copied from a local server uses your local address. Copy links from the hosted app when you want to share them remotely.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` for container hosting. |
| `PORT` | `3000` | Server port. |
| `PUBLIC_ORIGIN` | Local request origin | Set this to the hosted HTTPS origin to enable secure cookies and validate browser writes. |
| `DATABASE_PATH` | `data/sutrula.sqlite` | SQLite database for accounts, sessions, trips, photos, and place search cache. |
| `GEOCODER_URL` | OpenStreetMap’s Nominatim search endpoint | Optional replacement endpoint supporting Nominatim JSONv2 results. |

The app uses Leaflet with [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/) and submits [Nominatim searches](https://operations.osmfoundation.org/policies/nominatim/) only on request. Live maps and place search need internet access. Use a suitable provider if usage outgrows the public services. Account access currently uses email and password. Email verification and password reset are outside this version.

Run syntax checks with `npm run check`.

## Sample imagery

The built-in ImageGen tool generated the [Kyoto cover](public/img/kyoto.webp) and the trip-card photos for [Lisbon](public/img/lisbon.webp), the [Olympic coast](public/img/olympic.webp), and [Joshua Tree](public/img/joshua-tree.webp). Personal journals use photos uploaded by the account owner.

<details>
<summary>Image prompts</summary>

- **Kyoto** — Use case: photorealistic-natural. Asset type: a single wide landscape hero photograph for an editorial travel journal web app, edge-to-edge 3:2 image which will also be cropped to a wide 2.7:1 strip. Photorealistic 35mm editorial travel photograph looking down a gently sloping historic street in Higashiyama Kyoto at sunrise, with the recognizable Yasaka pagoda on the right half near x=68%, layered traditional dark cedar storefronts and a few amber lanterns, atmospheric soft warm rose sky in the right top area and very dark warmly toned building in the left half to give negative space for overlay white text. Distant greenery. No text, graphics, logos, prominent people. Authentic travel photography, rich dark browns and amber, subdued warm pink, tactile film grain. Keep pagoda roof and road legible when cropped to the central horizontal strip.
- **Trip cards** — Use case photorealistic-natural. An edge-to-edge 2 by 2 contact sheet of FOUR separate wide real-looking editorial travel photographs, equal quadrants with clean edges TOUCHING, no borders or separation, no typography, overall 3:2 landscape format, intended to cut into four separate app card images. Top left: Lisbon from a viewpoint, warm sun over layered terracotta rooftops and cream buildings and blue water in the far background, film travel photography. Top right: Olympic National Park, rugged Washington Pacific coastline with sea stacks surrounded by dense evergreen trees and mist, muted cool green with grey blue sky. Bottom left: desert Joshua Tree with a Joshua tree against chunky boulders in hazy late afternoon sun, warm rust and sand. Bottom right: bright cinnabar torii gates at Fushimi Inari Kyoto viewed down the corridor, warm real afternoon light, natural photo, no people. Each photograph composed to fill only its exact quadrant independently. Beautiful authentic composition, fine film grain.

</details>
