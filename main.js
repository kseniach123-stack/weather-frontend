const STORAGE_LAST_CITY = "weatherAppLastCity";
const STORAGE_CACHE = "weatherAppCacheV1";
const CACHE_TTL_MS = 8 * 60 * 1000;
const SUGGEST_DEBOUNCE_MS = 300;
const GEOCODE_SUGGEST_COUNT = 8;

function showToast(message, variant = "error") {
    const region = document.getElementById("toast-region");
    if (!region) return;
    const el = document.createElement("div");
    el.className = `toast toast--${variant === "info" ? "info" : "error"}`;
    el.setAttribute("role", "status");
    el.textContent = message;
    region.appendChild(el);
    const t = window.setTimeout(() => {
        el.remove();
    }, 5200);
    el.addEventListener("click", () => {
        window.clearTimeout(t);
        el.remove();
    });
}

function getLastCity() {
    try {
        const v = localStorage.getItem(STORAGE_LAST_CITY);
        return v && v.trim() ? v.trim() : null;
    } catch {
        return null;
    }
}

function saveLastCity(name) {
    if (!name || typeof name !== "string") return;
    try {
        localStorage.setItem(STORAGE_LAST_CITY, name.trim());
    } catch {
        /* ignore quota */
    }
}

function roundCoord(n) {
    return Math.round(Number(n) * 1000) / 1000;
}

function cacheKeyForGeo(lat, lon) {
    return `geo:${roundCoord(lat)},${roundCoord(lon)}`;
}

function cacheKeyForCity(city) {
    return `city:${(city || "").trim().toLowerCase()}`;
}

function readWeatherCache() {
    try {
        const raw = localStorage.getItem(STORAGE_CACHE);
        if (!raw) return null;
        const data = JSON.parse(raw);
        if (!data || !data.cacheKey || !data.weatherData || !data.savedAt) return null;
        return data;
    } catch {
        return null;
    }
}

function isCacheFresh(entry) {
    return entry && Date.now() - entry.savedAt < CACHE_TTL_MS;
}

function writeWeatherCache(entry) {
    try {
        localStorage.setItem(STORAGE_CACHE, JSON.stringify(entry));
    } catch {
        /* ignore */
    }
}

function tryRenderFromCache(cacheKey) {
    const entry = readWeatherCache();
    if (!entry || !isCacheFresh(entry) || entry.cacheKey !== cacheKey) return false;
    renderWeather(entry.weatherData, entry.cityName);
    return true;
}

async function fetchWeather(city = "Kherson", lat = null, lon = null, preferredName = null) {
    let cacheKey;
    if (lat != null && lon != null) {
        cacheKey = cacheKeyForGeo(lat, lon);
    } else {
        cacheKey = cacheKeyForCity(city);
    }

    if (tryRenderFromCache(cacheKey)) {
        return;
    }

    const loadingEl = document.getElementById("loading");
    if (loadingEl) {
        loadingEl.classList.remove("hidden");
    }
    try {
        if (location.protocol === "file:") {
            console.warn("Running from file:// can block network requests. Use a local server.");
        }
        let latitude;
        let longitude;
        let cityName = city;
        if (lat == null || lon == null) {
            const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}`;
            const geoResponse = await fetch(geoUrl);
            if (!geoResponse.ok) {
                throw new Error(`Geocoding request failed (${geoResponse.status})`);
            }
            const geoData = await geoResponse.json();

            if (!geoData.results) {
                showToast("City not found. Try another name.", "error");
                return;
            }
            latitude = geoData.results[0].latitude;
            longitude = geoData.results[0].longitude;
            cityName = geoData.results[0].name;
        } else {
            latitude = lat;
            longitude = lon;
            if (preferredName) {
                cityName = preferredName;
            } else {
                try {
                    const reverseGeoUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`;
                    const reverseGeoResponse = await fetch(reverseGeoUrl);
                    if (reverseGeoResponse.ok) {
                        const revData = await reverseGeoResponse.json();
                        cityName = revData.city || revData.locality || revData.principalSubdivision || "My Location";
                    } else {
                        cityName = "My Location";
                    }
                } catch (error) {
                    console.warn("Reverse geocoding failed:", error);
                    cityName = "My Location";
                }
            }
        }

        const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&daily=temperature_2m_max,temperature_2m_min,weather_code&forecast_days=14&hourly=relativehumidity_2m,apparent_temperature,surface_pressure,visibility&current_weather=true&timezone=auto`;
        const weatherResponse = await fetch(weatherUrl);
        if (!weatherResponse.ok) {
            throw new Error(`Weather request failed (${weatherResponse.status})`);
        }
        const weatherData = await weatherResponse.json();
        renderWeather(weatherData, cityName);
        saveLastCity(cityName);
        writeWeatherCache({
            cacheKey,
            savedAt: Date.now(),
            cityName,
            weatherData,
            latitude,
            longitude,
        });
    } catch (error) {
        console.error("Error fetching weather data:", error);
        const isNetwork =
            error instanceof TypeError ||
            (error &&
                typeof error === "object" &&
                "message" in error &&
                /fetch|network|failed to load/i.test(String(error.message)));
        const msg = isNetwork
            ? "No network or the server did not respond. Check your connection or open the page via a local server."
            : "Could not load data. Check your internet or open the site through a local server (e.g. Live Server).";
        showToast(msg, "error");
    } finally {
        if (loadingEl) {
            loadingEl.classList.add("hidden");
        }
    }
}

function getWeatherIconName(code) {
    if (code === 0) return "sunny.svg";
    if (code === 1) return "partly cloudy.svg";
    if (code === 2) return "passing clouds warm.svg";
    if (code === 3) return "overcast.svg";
    if (code === 45 || code === 48) return "fog chilly.svg";
    if (code === 51 || code === 53 || code === 55) return "chilly drizzle.svg";
    if (code === 61 || code === 63 || code === 65) return "shower passing clouds cool.svg";
    if (code === 71 || code === 73 || code === 75) return "light snow.svg";
    if (code === 80 || code === 81 || code === 82) return "sprinkle.svg";
    if (code === 95 || code === 96 || code === 99) return "warm thunder.svg";
    return "overcast.svg";
}

function updateLottie(code, currentDate) {
    const player = document.getElementById("main-lottie");
    if (!player) return;
    let fileName = "sunny.json";
    let isNightTheme = false;
    if (currentDate instanceof Date) {
        const hour = currentDate.getHours();
        isNightTheme = hour < 6 || hour >= 19;
    } else {
        isNightTheme = document.body.classList.contains("theme-night");
    }

    if (code === 0) {
        fileName = isNightTheme ? "Weather-night.json" : "sunny.json";
    } else if (code === 1 || code === 2 || code === 3) {
        fileName = isNightTheme ? "Weather Night - Scattered clouds.json" : "Weather Day - scattered clouds.json";
    } else if (code === 45 || code === 48) {
        fileName = "Weather Day - mist.json";
    } else if (code === 51 || code === 53 || code === 55 || code === 61 || code === 63 || code === 65 || code === 80 || code === 81 || code === 82) {
        fileName = "Weather Day - rain.json";
    } else if (code === 71 || code === 73 || code === 75 || code === 77 || code === 85 || code === 86) {
        fileName = "snow icon.json";
    } else if (code === 95 || code === 96 || code === 99) {
        fileName = "Wind and rain.json";
    }

    const lottieUrl = `Lottie/${encodeURIComponent(fileName)}`;
    player.setAttribute("src", lottieUrl);
    if (typeof player.load === "function") {
        player.load(lottieUrl);
    }
}

function renderWeather(weatherData, cityName) {
    const currentTimeIso = weatherData.current_weather?.time;
    const unitSymbol = "°C";
    const cityHeader = document.querySelector(".weather-info h2");
    if (cityHeader) {
        const tempValue = toDisplayTemp(weatherData.current_weather?.temperature);
        cityHeader.innerHTML = `${cityName} <span>${tempValue}${unitSymbol}</span>`;
    }
    let currentDate = null;
    if (currentTimeIso) {
        currentDate = new Date(currentTimeIso);
        const timeEl = document.getElementById("current-time");
        const dateEl = document.getElementById("current-date");
        if (timeEl) {
            timeEl.textContent = currentDate.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
        }
        if (dateEl) {
            dateEl.textContent = "";
        }
        applyDayNightTheme(currentDate);
        applyWeatherTheme(weatherData.current_weather?.weathercode, weatherData.current_weather?.temperature, currentDate);
    }
    if (weatherData.current_weather?.weathercode != null) {
        updateLottie(weatherData.current_weather.weathercode, currentDate);
    }
    const feelsEl = document.getElementById("temp-feels");
    if (feelsEl) {
        const hourlyTimes = weatherData.hourly?.time || [];
        const hourlyFeels = weatherData.hourly?.apparent_temperature || [];
        let feelsValue = hourlyFeels[0];
        if (currentTimeIso && hourlyTimes.length === hourlyFeels.length) {
            const idx = hourlyTimes.indexOf(currentTimeIso);
            if (idx !== -1) feelsValue = hourlyFeels[idx];
        }
        const feelsText = feelsValue != null ? `${toDisplayTemp(feelsValue)}${unitSymbol}` : `--${unitSymbol}`;
        const feelsSpan = feelsEl.querySelector(".feels-value");
        if (feelsSpan) {
            feelsSpan.textContent = feelsText;
        } else {
            feelsEl.innerHTML = `Feels like <span class="feels-value">${feelsText}</span>`;
        }
    }
    if (document.getElementById("humidity")) {
        const hourlyTimes = weatherData.hourly?.time || [];
        const hourlyHumidity = weatherData.hourly?.relativehumidity_2m || [];
        const currentTime = weatherData.current_weather?.time;
        let humidityValue = hourlyHumidity[0];
        if (currentTime && hourlyTimes.length === hourlyHumidity.length) {
            const idx = hourlyTimes.indexOf(currentTime);
            if (idx !== -1) humidityValue = hourlyHumidity[idx];
        }
        document.getElementById("humidity").innerText = humidityValue != null ? `${humidityValue}%` : "--%";
    }
    if (document.getElementById("wind")) {
        document.getElementById("wind").innerText = `${weatherData.current_weather.windspeed}km/h`;
    }
    if (document.getElementById("pressure")) {
        const hourlyTimes = weatherData.hourly?.time || [];
        const hourlyPressure = weatherData.hourly?.surface_pressure || [];
        let pressureValue = hourlyPressure[0];
        if (currentTimeIso && hourlyTimes.length === hourlyPressure.length) {
            const idx = hourlyTimes.indexOf(currentTimeIso);
            if (idx !== -1) pressureValue = hourlyPressure[idx];
        }
        document.getElementById("pressure").innerText = pressureValue != null ? `${Math.round(pressureValue)} hPa` : "-- hPa";
    }
    if (document.getElementById("visibility")) {
        const hourlyTimes = weatherData.hourly?.time || [];
        const hourlyVisibility = weatherData.hourly?.visibility || [];
        let visibilityValue = hourlyVisibility[0];
        if (currentTimeIso && hourlyTimes.length === hourlyVisibility.length) {
            const idx = hourlyTimes.indexOf(currentTimeIso);
            if (idx !== -1) visibilityValue = hourlyVisibility[idx];
        }
        const kmValue = visibilityValue != null ? Math.round(visibilityValue / 100) / 10 : null;
        document.getElementById("visibility").innerText = kmValue != null ? `${kmValue} km` : "-- km";
    }
    const todayIso = currentTimeIso && typeof currentTimeIso === "string" ? currentTimeIso.slice(0, 10) : null;
    renderForecast(weatherData.daily, unitSymbol, todayIso);
    if (!currentTimeIso) {
        applyWeatherTheme(weatherData.current_weather?.weathercode, weatherData.current_weather?.temperature, null);
    }
}

function applyDayNightTheme(currentDate) {
    const hour = currentDate.getHours();
    const isNight = hour < 6 || hour >= 19;
    document.body.classList.toggle("theme-night", isNight);
    document.body.classList.toggle("theme-day", !isNight);
}

function toDisplayTemp(value) {
    if (value == null || Number.isNaN(value)) return "--";
    return Math.round(value);
}

function renderForecast(daily, unitSymbol, todayIso) {
    const grid = document.getElementById("forecast-grid");
    if (!grid || !daily) return;
    grid.innerHTML = "";
    const times = daily.time || [];
    for (let i = 0; i < times.length; i++) {
        const dayStr = typeof times[i] === "string" ? times[i].slice(0, 10) : null;
        const isToday = todayIso && dayStr === todayIso;
        const date = new Date(times[i]);
        const dayLabel = date.toLocaleDateString("en-US", { month: "short", day: "2-digit" });
        const dayT = toDisplayTemp(daily.temperature_2m_max[i]);
        const nightT = toDisplayTemp(daily.temperature_2m_min[i]);
        const weatherCode = daily.weather_code[i];
        const iconName = getWeatherIconName(weatherCode);
        const card = document.createElement("div");
        card.className = "grid-item glass" + (isToday ? " grid-item--today" : "");
        card.innerHTML = `
            ${isToday ? '<span class="today-badge">Today</span>' : ""}
            <h3>${dayLabel}</h3>
            <img src="weather icons/${iconName}" alt="${dayLabel} forecast" class="day-weather-icon">
            <p>${dayT}${unitSymbol}<span>${nightT}${unitSymbol}</span></p>
        `;
        grid.appendChild(card);
    }
}

function applyWeatherTheme(code, temperature, currentDate) {
    const root = document.documentElement;
    let primary = "#4facfe";
    let secondary = "#00f2fe";
    let tertiary = secondary;
    let glassBg = "rgba(255, 255, 255, 0.12)";
    let glassShadow = "0 8px 30px rgba(0, 0, 0, 0.08)";
    let textColor = "white";
    const hour = currentDate ? currentDate.getHours() : null;
    const isNight = hour != null && (hour < 6 || hour >= 19);
    const isSunrise = hour != null && hour >= 5 && hour < 8;
    const isStorm = code === 95 || code === 96 || code === 99;
    const isHot = temperature != null && temperature >= 30;
    const isRain = code === 51 || code === 53 || code === 55 || code === 61 || code === 63 || code === 65 || code === 80 || code === 81 || code === 82;
    const isSnow = code === 71 || code === 73 || code === 75 || code === 77 || code === 85 || code === 86;
    const isFog = code === 45 || code === 48;

    if (isNight) {
        primary = "#141e30";
        secondary = "#243b55";
        tertiary = secondary;
    } else if (isSunrise) {
        primary = "#ff9a9e";
        secondary = "#fecfef";
        tertiary = secondary;
    } else if (isStorm) {
        primary = "#0f0c29";
        secondary = "#302b63";
        tertiary = "#24243e";
    } else if (isHot) {
        primary = "#f83600";
        secondary = "#f9d423";
        tertiary = secondary;
    }
    if (code === 0) {
        primary = "#4facfe";
        secondary = "#00f2fe";
    } else if (code === 1 || code === 2) {
        primary = "#6dd5ed";
        secondary = "#2193b0";
    } else if (code === 3 || code === 45 || code === 48) {
        primary = "#757f9a";
        secondary = "#d7dde8";
    } else if (code === 51 || code === 53 || code === 55 || code === 61 || code === 63 || code === 65 || code === 80 || code === 81 || code === 82) {
        primary = "#4b6cb7";
        secondary = "#182848";
    } else if (code === 71 || code === 73 || code === 75 || code === 77 || code === 85 || code === 86) {
        primary = "#8e9eab";
        secondary = "#eef2f3";
    }
    if (isRain) {
        glassBg = "rgba(255, 255, 255, 0.08)";
    }
    if (code === 0) {
        glassShadow = "0 8px 30px rgba(255, 215, 0, 0.25)";
    }
    if (isSnow) {
        glassShadow = "0 8px 30px rgba(255, 255, 255, 0.35)";
    }
    if (isFog) {
        textColor = "#333";
    }
    root.style.setProperty("--primary-color", primary);
    root.style.setProperty("--secondary-color", secondary);
    root.style.setProperty("--tertiary-color", tertiary);
    root.style.setProperty("--glass-bg", glassBg);
    root.style.setProperty("--glass-shadow", glassShadow);
    root.style.setProperty("--text-color", textColor);
}

function showCachedSnapshotIfFresh() {
    const entry = readWeatherCache();
    if (entry && isCacheFresh(entry)) {
        renderWeather(entry.weatherData, entry.cityName);
        return true;
    }
    return false;
}

window.addEventListener("load", () => {
    showCachedSnapshotIfFresh();
    const fallbackCity = getLastCity() || "Kherson";
    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
            (position) => {
                const lat = position.coords.latitude;
                const lon = position.coords.longitude;
                fetchWeather("My Location", lat, lon);
            },
            (error) => {
                console.warn("Geolocation error:", error);
                fetchWeather(fallbackCity);
            }
        );
    } else {
        fetchWeather(fallbackCity);
    }
});

const cityForm = document.getElementById("city-form");
if (cityForm) {
    cityForm.addEventListener("submit", function (event) {
        event.preventDefault();
        hideCitySuggestions();
        const city = document.getElementById("city-input").value;
        if (city) {
            fetchWeather(city);
            document.getElementById("city-input").value = "";
        }
    });
}

const cityInput = document.getElementById("city-input");
const citySuggestionsEl = document.getElementById("city-suggestions");
let suggestTimer = null;
let activeSuggestIndex = -1;
let lastSuggestResults = [];

function setSuggestionsExpanded(open) {
    if (!cityInput) return;
    cityInput.setAttribute("aria-expanded", open ? "true" : "false");
}

function hideCitySuggestions() {
    if (!citySuggestionsEl) return;
    citySuggestionsEl.classList.add("hidden");
    citySuggestionsEl.hidden = true;
    citySuggestionsEl.innerHTML = "";
    setSuggestionsExpanded(false);
    activeSuggestIndex = -1;
    lastSuggestResults = [];
}

function renderSuggestionList(results) {
    if (!citySuggestionsEl) return;
    citySuggestionsEl.innerHTML = "";
    if (!results.length) {
        hideCitySuggestions();
        return;
    }
    results.forEach((r, i) => {
        const li = document.createElement("li");
        li.setAttribute("role", "option");
        li.id = `city-opt-${i}`;
        const admin = [r.admin1, r.country || r.country_code].filter(Boolean).join(", ");
        li.innerHTML = `<span class="suggestion-name">${r.name}</span>${admin ? `<span class="suggestion-meta">${admin}</span>` : ""}`;
        li.addEventListener("mousedown", (e) => {
            e.preventDefault();
            const label = admin ? `${r.name}, ${admin}` : r.name;
            hideCitySuggestions();
            if (cityInput) cityInput.value = "";
            fetchWeather(r.name, r.latitude, r.longitude, label);
        });
        citySuggestionsEl.appendChild(li);
    });
    citySuggestionsEl.classList.remove("hidden");
    citySuggestionsEl.hidden = false;
    setSuggestionsExpanded(true);
}

async function fetchCitySuggestions(query) {
    const q = query.trim();
    if (q.length < 2) {
        hideCitySuggestions();
        return;
    }
    try {
        const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=${GEOCODE_SUGGEST_COUNT}`;
        const res = await fetch(url);
        if (!res.ok) return;
        const data = await res.json();
        if (!data.results || !data.results.length) {
            hideCitySuggestions();
            return;
        }
        lastSuggestResults = data.results;
        renderSuggestionList(data.results);
    } catch {
        hideCitySuggestions();
    }
}

if (cityInput && citySuggestionsEl) {
    cityInput.addEventListener("input", () => {
        window.clearTimeout(suggestTimer);
        const q = cityInput.value;
        if (q.trim().length < 2) {
            hideCitySuggestions();
            return;
        }
        suggestTimer = window.setTimeout(() => {
            fetchCitySuggestions(q);
        }, SUGGEST_DEBOUNCE_MS);
    });

    cityInput.addEventListener("keydown", (e) => {
        if (!citySuggestionsEl || citySuggestionsEl.classList.contains("hidden")) return;
        const items = citySuggestionsEl.querySelectorAll("li");
        if (!items.length) return;
        if (e.key === "ArrowDown") {
            e.preventDefault();
            activeSuggestIndex = Math.min(activeSuggestIndex + 1, items.length - 1);
            items.forEach((node, idx) => node.setAttribute("aria-selected", idx === activeSuggestIndex ? "true" : "false"));
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            activeSuggestIndex = Math.max(activeSuggestIndex - 1, 0);
            items.forEach((node, idx) => node.setAttribute("aria-selected", idx === activeSuggestIndex ? "true" : "false"));
        } else if (e.key === "Enter" && activeSuggestIndex >= 0) {
            const r = lastSuggestResults[activeSuggestIndex];
            if (r) {
                e.preventDefault();
                const admin = [r.admin1, r.country || r.country_code].filter(Boolean).join(", ");
                const label = admin ? `${r.name}, ${admin}` : r.name;
                hideCitySuggestions();
                cityInput.value = "";
                fetchWeather(r.name, r.latitude, r.longitude, label);
            }
        } else if (e.key === "Escape") {
            hideCitySuggestions();
        }
    });

    document.addEventListener("click", (e) => {
        if (
            cityInput &&
            citySuggestionsEl &&
            !cityInput.contains(e.target) &&
            !citySuggestionsEl.contains(e.target)
        ) {
            hideCitySuggestions();
        }
    });
}

const forecastGrid = document.getElementById("forecast-grid");
if (forecastGrid) {
    forecastGrid.addEventListener(
        "wheel",
        (event) => {
            if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
                event.preventDefault();
                forecastGrid.scrollLeft += event.deltaY * 1.5;
            }
        },
        { passive: false }
    );
}
