/**
 * Canonical z-index stacking tiers for Apex Skill Run.
 * Keep overlays ordered deterministically across map sheets, header, nav dock,
 * entity inspectors, search, submission modals, and full-screen video lightboxes.
 */
export const Z_LAYER = {
  /** Mobile bottom sheet backdrop & drawer over the map canvas */
  SHEET_BACKDROP: "z-40",
  SHEET: "z-50",
  /** Mobile floating map pin preview card & restore pill */
  PIN_PREVIEW: "z-[60]",
  /** Top sticky/fixed application header */
  HEADER: "z-[70]",
  /** Mobile floating bottom navigation dock & transient network toast */
  NAV_DOCK: "z-[100]",
  OFFLINE_TOAST: "z-[105]",
  /** Entity inspector modal & co-located spot picker */
  INSPECTOR: "z-[110]",
  DROPDOWN: "z-[120]",
  SPOT_PICKER: "z-[125]",
  /** Command palette / global search */
  SEARCH: "z-[130]",
  /** Blocking action modals (Submit, Onboarding, Story Card preview) */
  MODAL: "z-[200]",
  /** Top-most media preview lightboxes */
  LIGHTBOX: "z-[260]",
} as const;
