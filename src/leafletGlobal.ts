// Leaflet plugins written as plain scripts (leaflet.markercluster) extend a global `L`: give
// them the module's. Imported before them, so it runs first.
import L from 'leaflet';

(window as unknown as { L: typeof L }).L = L;

export default L;
