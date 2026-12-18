/* GRO Monitor Territorial Denise
   Limite consultado no serviço ArcGIS REST do INTERMAT.
   Município: código IBGE 5103452 (Denise-MT).
*/
"use strict";

// Fontes oficiais alternativas do INTERMAT. Todas consultam apenas o código IBGE de Denise.
// A camada municipal usa mn_no como campo codificado (código IBGE -> nome do município).
const BOUNDARY_QUERIES = [
  "https://intergeo.intermat.mt.gov.br/server/rest/services/INTERMAT_CARTOGRAFIA/LIM_LIMITE_POLITICO_ADMINISTRATIVO_A/FeatureServer/0/query?where=mn_no%3D%275103452%27&outFields=*&returnGeometry=true&outSR=4326&f=geojson",
  "https://intergeo.intermat.mt.gov.br/server/rest/services/INTERMAT_CARTOGRAFIA/LIM_LIMITE_POLITICO_ADMINISTRATIVO_A/MapServer/0/query?where=mn_no%3D%275103452%27&outFields=*&returnGeometry=true&outSR=4326&f=geojson",
  "https://intergeo.intermat.mt.gov.br/server/rest/services/INTERMAT_CARTOGRAFIA/Base_Cartografica_Completa/FeatureServer/13/query?where=mn_no%3D%275103452%27&outFields=*&returnGeometry=true&outSR=4326&f=geojson",
  "https://intergeo.intermat.mt.gov.br/server/rest/services/INTERGEO/Base_Cartografica/FeatureServer/13/query?where=mn_no%3D%275103452%27&outFields=*&returnGeometry=true&outSR=4326&f=geojson",
  "https://intergeo.intermat.mt.gov.br/server/rest/services/INTERMAT_CARTOGRAFIA/Base_Cartografica_Completa/MapServer/13/query?where=mn_no%3D%275103452%27&outFields=*&returnGeometry=true&outSR=4326&f=json"
];

const DB_NAME = "GRO_Monitor_Denise";
const STORE = "dados";
const BOUNDARY_KEY = "limite_denise_inter mat_2021".replace(" ", "");
const $ = (id) => document.getElementById(id);

let map, boundaryLayer, positionMarker, accuracyCircle, watchId = null;
let boundary = null;
let lastInside = null;
let lastPosition = null;
let alertLockUntil = 0;

function setConnection() {
  $("connection").textContent = navigator.onLine ? "ONLINE" : "OFFLINE";
}
window.addEventListener("online", setConnection);
window.addEventListener("offline", setConnection);

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function saveBoundary(data) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(data, BOUNDARY_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function readBoundary() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(BOUNDARY_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

function initMap() {
  if (!window.L) {
    $("statusDetail").textContent = "Biblioteca do mapa não carregada. Conecte à internet e atualize a página.";
    return;
  }
  map = L.map("map", { zoomControl: true }).setView([-14.73, -57.05], 10);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
}

function drawBoundary(data) {
  boundary = data;
  if (!map) return;
  if (boundaryLayer) map.removeLayer(boundaryLayer);
  boundaryLayer = L.geoJSON(data, {
    style: { color: "#e3a400", weight: 3, opacity: 1, fillColor: "#f6ca52", fillOpacity: 0.13 }
  }).addTo(map);
  map.fitBounds(boundaryLayer.getBounds(), { padding: [15, 15] });
  $("boundaryState").textContent = "CARREGADO";
  $("downloadKmlBtn").disabled = false;
}

async function fetchOfficialBoundary() {
  const cached = await readBoundary().catch(() => null);
  if (cached?.geometry) {
    drawBoundary(cached);
    $("statusDetail").textContent = "Limite municipal carregado do armazenamento offline.";
    return;
  }
  if (!navigator.onLine) {
    $("boundaryState").textContent = "OFFLINE";
    $("statusDetail").textContent = "Não há limite salvo neste aparelho. Conecte à internet para carregar a base cartográfica oficial.";
    return;
  }

  $("boundaryState").textContent = "CARREGANDO...";
  $("statusDetail").textContent = "Consultando as camadas oficiais do INTERMAT...";
  const failures = [];

  for (const url of BOUNDARY_QUERIES) {
    try {
      const response = await fetch(url, { method: "GET", cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const raw = await response.text();
      let result;
      try { result = JSON.parse(raw); }
      catch (_) { throw new Error("Resposta do serviço não está em JSON: " + raw.slice(0, 100)); }
      if (result.error) throw new Error(result.error.message || "Erro retornado pelo serviço cartográfico.");

      let feature = null;
      if (result.type === "FeatureCollection" && Array.isArray(result.features)) {
        const features = result.features;
        // A consulta deve devolver Denise. Nunca usa a primeira feição de uma lista genérica,
        // pois isso poderia classificar outro município como Denise.
        feature = features.find(item => {
          const props = item.properties || {};
          const values = [props.mn_no, props.mn_cod, props.codigo_ibge, props.cod_ibge]
            .map(v => String(v ?? "").trim().toUpperCase());
          return values.includes("5103452") || values.includes("DENISE");
        });
        if (!feature && features.length === 1) feature = features[0];
        if (!feature) throw new Error("A consulta não identificou uma única feição de DENISE (5103452). Feições retornadas: " + features.length);
      } else if (Array.isArray(result.features) && result.features.length) {
        const features = result.features;
        const matched = features.find(item => {
          const a = item.attributes || {};
          return [a.mn_no, a.mn_cod, a.codigo_ibge, a.cod_ibge].some(v =>
            ["5103452", "DENISE"].includes(String(v ?? "").trim().toUpperCase()));
        });
        const item = matched || (features.length === 1 ? features[0] : null);
        if (!item) throw new Error("A consulta ArcGIS retornou mais de uma feição sem identificar Denise.");
        if (item.geometry?.rings) feature = ringsToGeoJSON(item.geometry.rings);
      }

      if (!feature?.geometry && result.geometry?.rings) feature = ringsToGeoJSON(result.geometry.rings);
      if (!feature?.geometry) throw new Error("O serviço não retornou a geometria do município.");
      if (!["Polygon", "MultiPolygon"].includes(feature.geometry.type)) {
        throw new Error("Geometria em formato inesperado: " + feature.geometry.type);
      }

      const geojson = {
        type: "Feature",
        properties: {
          ...(feature.properties || {}),
          municipio: "DENISE", uf: "MT", codigo_ibge: "5103452",
          fonte: "INTERMAT-MT / Base Cartográfica Oficial"
        },
        geometry: feature.geometry
      };
      await saveBoundary(geojson);
      drawBoundary(geojson);
      $("statusDetail").textContent = "Limite municipal de Denise carregado da base oficial do INTERMAT e salvo neste aparelho para uso offline.";
      return;
    } catch (error) {
      console.error("Falha na consulta INTERMAT:", url, error);
      failures.push(error.name + ": " + error.message);
    }
  }

  $("boundaryState").textContent = "FALHA NO DOWNLOAD";
  $("statusDetail").textContent =
    "Não foi possível carregar o limite municipal nas camadas oficiais do INTERMAT. " +
    "O GPS continua funcionando, mas a classificação territorial aguarda o polígono. " +
    "Diagnóstico: " + failures.join(" | ");
}

/* ArcGIS entrega anéis. O GeoJSON usa Polygon; a regra par/ímpar
   abaixo também trata anéis internos ao testar o ponto. */
function ringsToGeoJSON(rings) {
  return {
    type: "Feature",
    properties: { municipio: "DENISE", uf: "MT", codigo_ibge: "5103452", fonte: "INTERMAT-MT" },
    geometry: { type: "Polygon", coordinates: rings }
  };
}

function pointInRing(point, ring) {
  const x = point[0], y = point[1];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = ((yi > y) !== (yj > y)) &&
      (x < (xj - xi) * (y - yi) / ((yj - yi) || Number.EPSILON) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}
function isInsideMunicipality(lat, lng) {
  if (!boundary) return null;
  const geometry = boundary.geometry;
  const rings = geometry.type === "MultiPolygon"
    ? geometry.coordinates.flat(1)
    : geometry.coordinates;
  let inside = false;
  for (const ring of rings) if (pointInRing([lng, lat], ring)) inside = !inside;
  return inside;
}

function updateStatus(inside, accuracy) {
  const card = $("statusCard");
  card.classList.toggle("inside", inside);
  card.classList.toggle("outside", !inside);
  $("territoryStatus").textContent = inside ? "DENTRO" : "FORA DO MUNICÍPIO";
  $("statusDetail").textContent = inside
    ? "Sua posição está dentro dos limites territoriais de Denise-MT."
    : "ATENÇÃO: sua posição foi identificada fora dos limites territoriais de Denise-MT.";
  $("gpsBadge").textContent = "GPS ATIVO · ±" + Math.round(accuracy) + " m";
  $("gpsBadge").className = "pill " + (inside ? "good" : "bad");
}

function triggerAlert() {
  const now = Date.now();
  if (now < alertLockUntil) return;
  alertLockUntil = now + 8000;
  if (navigator.vibrate) navigator.vibrate([500, 180, 500, 180, 800]);
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) {
      const ctx = new AudioContext();
      [0, 0.35, 0.7].forEach((delay) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.value = 880;
        gain.gain.value = 0.16;
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(ctx.currentTime + delay);
        osc.stop(ctx.currentTime + delay + 0.2);
      });
      setTimeout(() => ctx.close(), 1500);
    }
  } catch (e) { console.warn("Áudio indisponível", e); }
}

function onPosition(position) {
  const { latitude, longitude, accuracy } = position.coords;
  lastPosition = { latitude, longitude, accuracy };
  $("accuracy").textContent = "± " + Math.round(accuracy) + " m";
  $("coords").textContent = latitude.toFixed(6) + ", " + longitude.toFixed(6);
  $("lastUpdate").textContent = new Date(position.timestamp).toLocaleTimeString("pt-BR");
  if (map) {
    const latlng = [latitude, longitude];
    if (!positionMarker) {
      positionMarker = L.circleMarker(latlng, {
        radius: 8, color: "#fff", weight: 3, fillColor: "#1976d2", fillOpacity: 1
      }).addTo(map).bindPopup("Sua localização");
      accuracyCircle = L.circle(latlng, { radius: accuracy, color: "#1976d2", weight: 1, fillOpacity: 0.08 }).addTo(map);
    } else {
      positionMarker.setLatLng(latlng);
      accuracyCircle.setLatLng(latlng).setRadius(accuracy);
    }
  }

  // Evita alertas baseados em leituras muito imprecisas.
  $("gpsBadge").textContent = "GPS ATIVO · ±" + Math.round(accuracy) + " m";
  $("gpsBadge").className = "pill good";
  if (accuracy > 100) {
    $("statusDetail").textContent = "GPS ativo, mas com baixa precisão (±" + Math.round(accuracy) + " m). Aguardando leitura melhor para classificar a área.";
    $("gpsBadge").textContent = "GPS IMPRECISO";
    $("gpsBadge").className = "pill neutral";
    return;
  }
  const inside = isInsideMunicipality(latitude, longitude);
  if (inside === null) {
    $("territoryStatus").textContent = "AGUARDANDO LIMITE MUNICIPAL";
    $("statusDetail").textContent = "GPS ATIVO. A localização foi obtida, mas o polígono de Denise ainda não foi carregado. Verifique a internet e toque em RECARREGAR LIMITE.";
    return;
  }
  updateStatus(inside, accuracy);
  if ((lastInside === null && !inside) || (lastInside !== null && lastInside !== inside)) triggerAlert();
  lastInside = inside;
}

function onGpsError(error) {
  const messages = {
    1: "Permissão de localização negada. Autorize o GPS nas configurações do navegador.",
    2: "Localização indisponível. Verifique o GPS do aparelho.",
    3: "Tempo esgotado ao obter localização. Tente novamente."
  };
  $("statusDetail").textContent = messages[error.code] || "Erro ao obter localização.";
  $("gpsBadge").textContent = "ERRO GPS";
  $("gpsBadge").className = "pill neutral";
}

function startMonitoring() {
  if (!navigator.geolocation) {
    $("statusDetail").textContent = "Este navegador não oferece suporte à geolocalização.";
    return;
  }
  if (watchId !== null) return;
  lastInside = null;
  watchId = navigator.geolocation.watchPosition(onPosition, onGpsError, {
    enableHighAccuracy: true, maximumAge: 2000, timeout: 20000
  });
  $("startBtn").disabled = true;
  $("stopBtn").disabled = false;
  $("gpsBadge").textContent = "BUSCANDO GPS";
  $("gpsBadge").className = "pill neutral";
  $("statusDetail").textContent = boundary
    ? "Monitoramento iniciado. Aguardando posição GPS..."
    : "Monitoramento GPS iniciado. O limite de Denise ainda não foi carregado; a posição será exibida, mas a situação territorial depende do polígono.";
}
function stopMonitoring() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;
  $("gpsBadge").textContent = "GPS PARADO";
  $("gpsBadge").className = "pill neutral";
  $("statusDetail").textContent = "Monitoramento encerrado pelo usuário.";
}

function downloadKML() {
  if (!boundary?.geometry) return;
  const geometry = boundary.geometry;
  const polygons = geometry.type === "MultiPolygon" ? geometry.coordinates : [geometry.coordinates];
  const polygonKml = polygons.map(rings => {
    const outer = rings[0].map(p => `${p[0]},${p[1]},0`).join(" ");
    const holes = rings.slice(1).map(ring =>
      `<innerBoundaryIs><LinearRing><coordinates>${ring.map(p => `${p[0]},${p[1]},0`).join(" ")}</coordinates></LinearRing></innerBoundaryIs>`
    ).join("");
    return `<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${outer}</coordinates></LinearRing></outerBoundaryIs>${holes}</Polygon>`;
  }).join("");
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Limite Municipal de Denise-MT</name>
<Placemark><name>DENISE - MT</name><description>Fonte: INTERMAT-MT. Código IBGE 5103452.</description>
<MultiGeometry>${polygonKml}</MultiGeometry></Placemark></Document></kml>`;
  const blob = new Blob([kml], { type: "application/vnd.google-earth.kml+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = "limite_municipal_denise_mt.kml"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$("startBtn").addEventListener("click", startMonitoring);
$("stopBtn").addEventListener("click", stopMonitoring);
$("locateBtn").addEventListener("click", () => {
  if (lastPosition && map) map.setView([lastPosition.latitude, lastPosition.longitude], 15);
  else if (navigator.geolocation) navigator.geolocation.getCurrentPosition(onPosition, onGpsError, { enableHighAccuracy: true });
});
$("downloadKmlBtn").addEventListener("click", downloadKML);
$("retryBoundaryBtn").addEventListener("click", async () => {
  $("retryBoundaryBtn").disabled = true;
  $("boundaryState").textContent = "CARREGANDO...";
  await fetchOfficialBoundary();
  $("retryBoundaryBtn").disabled = false;
  if (boundary && lastPosition) onPosition({ coords: { latitude: lastPosition.latitude, longitude: lastPosition.longitude, accuracy: lastPosition.accuracy }, timestamp: Date.now() });
});

(async function boot() {
  setConnection();
  initMap();
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js").catch(console.warn);
  }
  await fetchOfficialBoundary();
  if (!boundary && $("boundaryState").textContent === "NÃO CARREGADO") {
    $("boundaryState").textContent = navigator.onLine ? "NÃO CARREGADO" : "OFFLINE";
  }
  $("gpsBadge").textContent = "GPS NÃO INICIADO";
})();
