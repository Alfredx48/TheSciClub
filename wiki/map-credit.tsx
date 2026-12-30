const LINK = 'underline underline-offset-2';

/**
 * Whose map it is, right beside each map: on the map itself it is folded behind the "i" from the
 * start, which OpenStreetMap allows only where it is also said next to the map.
 */
export function MapCredit() {
  return (
    <p className="mt-1.5 text-xs text-ink2">
      Map: ©{' '}
      <a href="https://www.openstreetmap.org/copyright" className={LINK}>
        OpenStreetMap
      </a>
      ,{' '}
      <a href="https://openmaptiles.org/" className={LINK}>
        OpenMapTiles
      </a>
      ,{' '}
      <a href="https://openfreemap.org/" className={LINK}>
        OpenFreeMap
      </a>
      ,{' '}
      <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" className={LINK}>
        Mapzen
      </a>
      ,{' '}
      <a href="https://www.geonames.org/" className={LINK}>
        GeoNames
      </a>
    </p>
  );
}
