// Open-Meteo addresses. Both accept a plain GET request and answer with JSON.
const GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";

// A saved forecast is reused for 30 minutes. After that a new request is sent.
const CACHE_MAX_AGE = 30 * 60 * 1000;

// localStorage keys for the unit choice and the recent cities.
const UNIT_KEY = "weather-unit";
const RECENT_KEY = "weather-recent";
const RECENT_LIMIT = 5;

// Short helper so the element lookups below fit on one line.
function byId(id) {
    return document.getElementById(id);
}

const form = byId("search-form");
const cityInput = byId("city-input");
const searchButton = byId("search-button");
const messageEl = byId("message");
const resultsEl = byId("results");
const currentEl = byId("current");
const forecastEl = byId("forecast");
const ageEl = byId("data-age");
const unitToggle = byId("unit-toggle");
const recentEl = byId("recent");
const staleLabel = byId("stale-label");

// What is on screen right now. The unit switch redraws from this instead of asking the API again.
let shown = null;
let unit = localStorage.getItem(UNIT_KEY) === "F" ? "F" : "C";

// Weather icons, drawn as simple lines on a 48x48 grid. Shapes with class "solid" are filled
// with the color of the card they sit on (see .wx in style.css), so a cloud can cover the sun.
const CLOUD = '<path class="solid" d="M14 36h21a7 7 0 0 0 0-14 10 10 0 0 0-19.4-2.5A7.5 7.5 0 0 0 14 36Z"/>';
const HIGH_CLOUD = `<g transform="translate(0 -6)">${CLOUD}</g>`;

const ICONS = {
    clear: '<circle class="sun" cx="24" cy="24" r="8"/>' +
        '<path class="sun" d="M24 6v5M24 37v5M6 24h5M37 24h5M11.3 11.3l3.5 3.5M33.2 33.2l3.5 3.5M11.3 36.7l3.5-3.5M33.2 14.8l3.5-3.5"/>',
    partly: '<circle class="sun" cx="17" cy="17" r="6"/>' +
        '<path class="sun" d="M17 5v3M5 17h3M8.5 8.5l2 2M25.5 8.5l-2 2M8.5 25.5l2-2"/>' +
        `<g transform="translate(4 3)">${CLOUD}</g>`,
    cloudy: `<g transform="translate(0 -2)">${CLOUD}</g>`,
    fog: HIGH_CLOUD + '<path d="M10 38h28M14 43h20"/>',
    drizzle: HIGH_CLOUD + '<path stroke-width="3" d="M17 37v.5M24 40v.5M31 37v.5M20 44v.5M28 44v.5"/>',
    rain: HIGH_CLOUD + '<path d="M17 36l-2 5M25 36l-2 5M33 36l-2 5"/>',
    snow: HIGH_CLOUD + '<path d="M17 37v6M14.4 38.5l5.2 3M14.4 41.5l5.2-3M31 37v6M28.4 38.5l5.2 3M28.4 41.5l5.2-3"/>',
    showers: HIGH_CLOUD + '<path stroke-width="2.6" d="M15 35l-3 8M21 35l-3 8M27 35l-3 8M33 35l-3 8"/>',
    snowShowers: HIGH_CLOUD +
        '<path d="M13 36v5M10.8 37.3l4.4 2.5M10.8 39.8l4.4-2.5M24 39v5M21.8 40.3l4.4 2.5M21.8 42.8l4.4-2.5M35 36v5M32.8 37.3l4.4 2.5M32.8 39.8l4.4-2.5"/>',
    storm: HIGH_CLOUD + '<path class="bolt" d="M25 31l-5 8h5l-3 7 8-10h-5l3-5Z"/>',
    unknown: '<circle cx="24" cy="24" r="15"/><path d="M19.5 20a4.5 4.5 0 1 1 6 4.2c-1 .4-1.5 1.2-1.5 2.3V28M24 33v.5"/>'
};

// Table 1 of the assignment: weather code -> [Persian description, icon name].
// This is the only place the codes are mapped; the big card and the day cards both go through describeWeather().
const WEATHER_CODES = {
    0: ["صاف", "clear"],
    1: ["کمی ابری", "partly"],
    2: ["کمی ابری", "partly"],
    3: ["ابری", "cloudy"],
    45: ["مه", "fog"],
    48: ["مه", "fog"],
    51: ["نم‌نم باران", "drizzle"],
    53: ["نم‌نم باران", "drizzle"],
    55: ["نم‌نم باران", "drizzle"],
    56: ["نم‌نم باران", "drizzle"],
    57: ["نم‌نم باران", "drizzle"],
    61: ["باران", "rain"],
    63: ["باران", "rain"],
    65: ["باران", "rain"],
    66: ["باران", "rain"],
    67: ["باران", "rain"],
    71: ["برف", "snow"],
    73: ["برف", "snow"],
    75: ["برف", "snow"],
    77: ["برف", "snow"],
    80: ["رگبار باران", "showers"],
    81: ["رگبار باران", "showers"],
    82: ["رگبار باران", "showers"],
    85: ["رگبار برف", "snowShowers"],
    86: ["رگبار برف", "snowShowers"],
    95: ["رعد و برق", "storm"],
    96: ["رعد و برق", "storm"],
    99: ["رعد و برق", "storm"]
};

// Wraps one of the icon drawings above in an <svg> tag.
function weatherIcon(name) {
    return `<svg class="wx" viewBox="0 0 48 48" aria-hidden="true">${ICONS[name]}</svg>`;
}

// Returns { text, icon } for a weather code. Codes missing from the table get the "unknown" text and icon.
function describeWeather(code) {
    const entry = WEATHER_CODES[code];
    if (!entry) {
        return { text: "نامشخص", icon: weatherIcon("unknown") };
    }
    return { text: entry[0], icon: weatherIcon(entry[1]) };
}

// Small drop shown next to the chance of rain on each day card.
const DROP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3s-6 7-6 11a6 6 0 0 0 12 0c0-4-6-11-6-11Z"/></svg>';

// Writes a message in the message area. isError switches to the red style.
function showMessage(text, isError = false) {
    messageEl.textContent = text;
    messageEl.classList.toggle("error", isError);
    messageEl.hidden = false;
}

// Empties and hides the message area.
function clearMessage() {
    messageEl.textContent = "";
    messageEl.hidden = true;
}

// Disables the search button while a request is running, so the same request can't be sent twice.
function setBusy(busy) {
    searchButton.disabled = busy;
}

// Asks the geocoding API for places with this name. Returns an empty array when nothing matches.
async function findPlaces(name) {
    const url = `${GEOCODE_URL}?name=${encodeURIComponent(name)}&count=5&language=fa`;
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Geocoding request failed with status ${response.status}`);
    }
    const json = await response.json();
    // No match is not an error for this API: the answer is still 200, there's just no "results" field.
    return json.results ?? [];
}

// Asks the forecast API for the current weather and the next 7 days of one place.
async function fetchForecast(place) {
    const params = [
        `latitude=${place.latitude}`,
        `longitude=${place.longitude}`,
        "current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day",
        "daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
        "timezone=auto",
        "forecast_days=7"
    ];
    const response = await fetch(`${FORECAST_URL}?${params.join("&")}`);
    if (!response.ok) {
        throw new Error(`Forecast request failed with status ${response.status}`);
    }
    return response.json();
}

// Runs for both the button and the Enter key, because both of them submit the form.
async function onSearch(event) {
    event.preventDefault(); // stay on the page, no reload

    const name = cityInput.value.trim();
    hideResults();

    if (name === "") {
        showMessage("لطفاً نام یک شهر را وارد کنید.", true);
        cityInput.focus();
        return;
    }

    clearMessage();
    setBusy(true);

    try {
        const places = await findPlaces(name);

        if (places.length === 0) {
            hideWeather();
            showMessage("شهری با این نام پیدا نشد", true);
        } else if (places.length === 1) {
            await openPlace(places[0]);
        } else {
            hideWeather();
            listPlaces(places);
        }
    } catch (error) {
        console.error(error);
        showMessage("ارتباط با سرویس برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره امتحان کنید.", true);
    } finally {
        setBusy(false);
    }
}

// Shows all matches so the user can choose. Province (admin1) and country are included
// because many cities share the same name.
function listPlaces(places) {
    resultsEl.replaceChildren();

    for (const place of places) {
        const item = document.createElement("li");

        const name = document.createElement("strong");
        name.textContent = place.name;

        const where = document.createElement("span");
        where.className = "where";
        // admin1 is missing for some places, so only the parts that exist are joined
        where.textContent = " - " + [place.admin1, place.country].filter(Boolean).join("، ");

        item.append(name, where);
        item.addEventListener("click", () => pickPlace(place));
        resultsEl.append(item);
    }

    resultsEl.hidden = false;
    showMessage("چند شهر با این نام پیدا شد. یکی را انتخاب کنید.");
}

// Hides the list of matches and removes its items.
function hideResults() {
    resultsEl.hidden = true;
    resultsEl.replaceChildren();
}

// Called when a city is chosen from the list of matchesor from the recent cities.
async function pickPlace(place) {
    if (searchButton.disabled) {
        return; // another request is still running
    }
    hideResults();
    clearMessage();
    setBusy(true);
    try {
        await openPlace(place);
    } finally {
        setBusy(false);
    }
}

// Shows the weather of a place. A saved copy younger than 30 minutes is shown without any request;
// otherwise a new request is sent and the saved copy is replaced with the answer.
async function openPlace(place) {
    const saved = readCache(place);

    if (saved && ageOf(saved) < CACHE_MAX_AGE) {
        render(place, saved.data);
        showAge(saved);
        rememberRecent(place);
        return;
    }

    try {
        const data = await fetchForecast(place);
        writeCache(place, data);
        render(place, data);
        rememberRecent(place);
    } catch (error) {
        console.error(error);
        // The request failed, but an older copy is better than an empty page
        if (saved) {
            render(place, saved.data, true);
            showAge(saved);
            showMessage("داده‌ی تازه دریافت نشد؛ آخرین داده‌ی ذخیره‌شده‌ی این شهر نمایش داده می‌شود.", true);
            return;
        }
        hideWeather();
        showMessage("گرفتن وضعیت هوا ممکن نشد. اتصال اینترنت را بررسی کنید و دوباره امتحان کنید.", true);
    }
}

// The storage key is made from the coordinates and not from the typed text,
// because the same city can be typed in Persian or in English.
function cacheKey(place) {
    return `forecast:${place.latitude.toFixed(3)},${place.longitude.toFixed(3)}`;
}

// Reads the saved { savedAt, data } of a place. Returns null if nothing (usable) is saved.
function readCache(place) {
    try {
        return JSON.parse(localStorage.getItem(cacheKey(place)));
    } catch {
        return null;
    }
}

// Saves the forecast answer together with the time it was received.
function writeCache(place, data) {
    try {
        localStorage.setItem(cacheKey(place), JSON.stringify({ savedAt: Date.now(), data }));
    } catch (error) {
        // Storage can be full or blocked. The page still works, it just won't have a cache.
        console.warn(error);
    }
}

// How old a saved entry is, in milliseconds.
function ageOf(entry) {
    return Date.now() - entry.savedAt;
}

// Writes under the card that the data came from the cache and how many minutes ago it was fetched.
function showAge(entry) {
    const minutes = Math.floor(ageOf(entry) / 60000);
    const when = minutes < 1 ? "کمتر از یک دقیقه پیش" : `${minutes.toLocaleString("fa-IR")} دقیقه پیش`;
    ageEl.textContent = `این داده از حافظه‌ی موقت آمده و ${when} گرفته شده است.`;
    ageEl.hidden = false;
}

// Hides the weather sections, for example after a search that found nothing.
function hideWeather() {
    currentEl.hidden = true;
    forecastEl.hidden = true;
}

// Draws the big cardand the seven day cards for one place.
function render(place, data, stale = false) {
    shown = { place, data };
    staleLabel.hidden = !stale;
    ageEl.hidden = true;
    drawCurrent(place, data);
    drawForecast(data);
}

// Rounds a temperature and puts the unit after it, e.g. "-3°C".
// The API always answers in Celsius, so Fahrenheit is calculated here.
function formatTemp(celsius, unitLabel) {
    if (unit === "F") {
        return `${Math.round(celsius * 9 / 5 + 32)}°F`;
    }
    return `${Math.round(celsius)}${unitLabel}`;
}

// Fills the big card: city and country, temperatures, humidity, wind, description and icon.
function drawCurrent(place, data) {
    const now = data.current;
    const units = data.current_units;
    const weather = describeWeather(now.weather_code);

    byId("place-name").textContent = [place.name, place.country].filter(Boolean).join("، ");
    byId("temp-now").textContent = formatTemp(now.temperature_2m, units.temperature_2m);
    byId("feels-like").textContent = formatTemp(now.apparent_temperature, units.apparent_temperature ?? units.temperature_2m);
    byId("humidity").textContent = `${now.relative_humidity_2m}${units.relative_humidity_2m}`;
    byId("wind").textContent = `${now.wind_speed_10m} ${units.wind_speed_10m}`;
    byId("condition").textContent = weather.text;
    byId("current-icon").innerHTML = weather.icon; // our own SVG string, not text from the API

    // Day and night only differ by this class. The colors are in style.css.
    currentEl.classList.toggle("day", now.is_day === 1);
    currentEl.hidden = false;
}

// The first card says "today", the rest get the Persian weekday name.
function dayName(isoDate, index) {
    if (index === 0) {
        return "امروز";
    }
    // Without the time part, "2026-11-12" is read as UTC midnight and can become
    // the previous day in time zones behind UTC. With "T00:00" it is local time.
    return new Date(`${isoDate}T00:00`).toLocaleDateString("fa-IR", { weekday: "long" });
}

// Builds the seven day cards. "daily" is an object of arrays, so day i is index i of every array.
function drawForecast(data) {
    const daily = data.daily;
    const unitLabel = data.daily_units?.temperature_2m_max ?? data.current_units.temperature_2m;

    forecastEl.replaceChildren();

    daily.time.forEach((date, i) => {
        // One card per day, filled from index i of each array
        const weather = describeWeather(daily.weather_code[i]);
        const rain = daily.precipitation_probability_max[i];

        const card = document.createElement("article");
        card.className = "day-card";
        // Everything in this template is either a number or our own text, nothing typed by the user
        card.innerHTML = `
            <h3 class="day-name">${dayName(date, i)}</h3>
            <div class="day-icon" title="${weather.text}">${weather.icon}</div>
            <p class="day-temps">
                <span class="hi">${formatTemp(daily.temperature_2m_max[i], unitLabel)}</span>
                <span class="lo">${formatTemp(daily.temperature_2m_min[i], unitLabel)}</span>
            </p>
            <p class="day-rain">${DROP_ICON}<span>${rain === null ? "-" : rain + "%"}</span></p>`;
        forecastEl.append(card);
    });

    forecastEl.hidden = false;
}

// Switches between °C and °F. Nothing is fetched; the data already on screen is drawn again.
function toggleUnit() {
    unit = unit === "C" ? "F" : "C";
    localStorage.setItem(UNIT_KEY, unit);
    paintUnitToggle();
    if (shown) {
        drawCurrent(shown.place, shown.data);
        drawForecast(shown.data);
    }
}

// The button shows both units, with the active one highlighted.
function paintUnitToggle() {
    const c = unit === "C" ? ' class="active"' : "";
    const f = unit === "F" ? ' class="active"' : "";
    unitToggle.innerHTML = `<span${c}>°C</span> | <span${f}>°F</span>`;
    unitToggle.setAttribute("aria-label", unit === "C" ? "نمایش دما به فارنهایت" : "نمایش دما به سلسیوس");
}

// Reads the recent cities. Anything broken in storage is treated as an empty list.
function loadRecent() {
    try {
        const list = JSON.parse(localStorage.getItem(RECENT_KEY));
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

// Puts a city at the front of the recent list, drops the older copy of it and keeps the last five.
function rememberRecent(place) {
    const { name, admin1, country, latitude, longitude } = place;
    const entry = { name, admin1, country, latitude, longitude };

    const list = loadRecent().filter((item) => cacheKey(item) !== cacheKey(entry));
    list.unshift(entry);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_LIMIT)));
    renderRecent();
}

// One button per recent city. The coordinates are already saved, so clicking skips the geocoding API.
function renderRecent() {
    const buttons = loadRecent().map((place) => {
        // A button for one saved city
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = place.name;
        button.title = [place.admin1, place.country].filter(Boolean).join("، ");
        button.addEventListener("click", () => pickPlace(place));
        return button;
    });
    recentEl.replaceChildren(...buttons);
    recentEl.hidden = buttons.length === 0;
}

form.addEventListener("submit", onSearch);
unitToggle.addEventListener("click", toggleUnit);

paintUnitToggle();
renderRecent();
