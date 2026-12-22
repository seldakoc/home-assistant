import type { DeviceId } from "@/lib/types";

export interface DeviceInfo {
  id: DeviceId;
  name: string;
  description: string;
  photoTips: string[];
  icon: React.ReactNode;
}

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export const DEVICES: DeviceInfo[] = [
  {
    id: "washing-machine",
    name: "Washing Machine",
    description: "Sort clothes by color and get program and temperature advice from the care label.",
    photoTips: [
      "A photo of the clothes you want to wash",
      "A close-up of each care label",
      "Optional: your machine's control panel, to match the exact program name",
    ],
    icon: (
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <rect x="8" y="5" width="32" height="38" rx="4" {...stroke} />
        <line x1="8" y1="13" x2="40" y2="13" {...stroke} />
        <circle cx="24" cy="28" r="9" {...stroke} />
        <path d="M17.5 29c3-2 6 2 9 0s4.5-1 5 0" {...stroke} />
        <circle cx="14" cy="9" r="1" fill="currentColor" />
        <circle cx="19" cy="9" r="1" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: "microwave",
    name: "Microwave",
    description: "Get heating, cooking or defrosting advice, using package instructions when they are readable.",
    photoTips: [
      "A photo of the food or its package",
      "A close-up of the microwave instructions on the package",
      "Optional: the bottom of the container (microwave-safe mark)",
    ],
    icon: (
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <rect x="4" y="10" width="40" height="28" rx="3" {...stroke} />
        <rect x="9" y="15" width="24" height="18" rx="2" {...stroke} />
        <line x1="38" y1="16" x2="38" y2="18" {...stroke} />
        <circle cx="38" cy="26" r="2.5" {...stroke} />
        <line x1="36" y1="32" x2="40" y2="32" {...stroke} />
      </svg>
    ),
  },
  {
    id: "refrigerator",
    name: "Refrigerator",
    description: "Find the right compartment for each food or drink in your photo.",
    photoTips: [
      "A photo of the products you want to store",
      "Optional: a close-up of the storage instructions on the package",
    ],
    icon: (
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <rect x="11" y="4" width="26" height="40" rx="3" {...stroke} />
        <line x1="11" y1="18" x2="37" y2="18" {...stroke} />
        <line x1="16" y1="9" x2="16" y2="13" {...stroke} />
        <line x1="16" y1="23" x2="16" y2="30" {...stroke} />
      </svg>
    ),
  },
];

export const DEVICE_BY_ID = Object.fromEntries(DEVICES.map((d) => [d.id, d])) as Record<DeviceId, DeviceInfo>;
