import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type { Point } from "../../shared/types.ts";

export interface Pin extends Point {
  id: number;
  label: string;
  title: string;
  look: "idle" | "picked" | "delivered" | "failed";
}

interface Props {
  depot: Point;
  pins: Pin[];
  /** Stops in driving order. The line starts and ends at the depot. */
  route?: Point[];
  onPin?: (id: number) => void;
  onPlace?: (point: Point) => void;
  label: string;
}

export function RouteMap({ depot, pins, route, onPin, onPlace, label }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>(null);
  const layer = useRef<L.LayerGroup>(null);
  const handlers = useRef({ onPin, onPlace });
  handlers.current = { onPin, onPlace };

  useEffect(() => {
    const m = L.map(box.current!, { zoomSnap: 0.5 }).setView([depot.lat, depot.lng], 14);
    m.attributionControl.setPrefix(false);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(m);
    m.on("click", (e) => handlers.current.onPlace?.({ lat: e.latlng.lat, lng: e.latlng.lng }));
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    const resize = new ResizeObserver(() => m.invalidateSize());
    resize.observe(box.current!);
    return () => {
      resize.disconnect();
      m.remove();
    };
  }, [depot.lat, depot.lng]);

  // Redraw only when something visible changed: polling hands over new but equal objects.
  const drawing = JSON.stringify([pins, route]);
  useEffect(() => {
    const group = layer.current!;
    group.clearLayers();
    if (route?.length) {
      const path = [depot, ...route, depot].map((p): L.LatLngTuple => [p.lat, p.lng]);
      L.polyline(path, { color: "#1e2326", weight: 8, interactive: false }).addTo(group);
      L.polyline(path, { color: "#d9f24b", weight: 3, dashArray: "10 9", interactive: false }).addTo(group);
    }
    marker(depot, "pin pin-depot", "Shop", "Shop").addTo(group);
    for (const pin of pins) {
      const m = marker(pin, `pin pin-${pin.look}`, pin.label, pin.title, Boolean(onPin)).addTo(group);
      if (onPin) m.on("click", () => handlers.current.onPin?.(pin.id));
    }
  }, [drawing, depot.lat, depot.lng, Boolean(onPin)]);

  // Move the view only when the set of places changes, not when one gets picked.
  const places = JSON.stringify(pins.map((p) => [p.lat, p.lng]).sort());
  useEffect(() => {
    if (!pins.length || onPlace) return;
    const points = [depot, ...pins].map((p): L.LatLngTuple => [p.lat, p.lng]);
    map.current!.fitBounds(L.latLngBounds(points), { padding: [36, 36], maxZoom: 16, animate: false });
  }, [places, depot.lat, depot.lng]);

  return <div ref={box} className={onPlace ? "map map-place" : "map"} role="region" aria-label={label} />;
}

function marker(at: Point, className: string, text: string, title: string, interactive = false) {
  const span = document.createElement("span");
  span.textContent = text;
  return L.marker([at.lat, at.lng], {
    icon: L.divIcon({ className, html: span, iconSize: undefined }),
    title,
    alt: title,
    interactive,
    keyboard: interactive,
  });
}
