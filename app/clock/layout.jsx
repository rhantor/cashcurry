// The name the clock gets on a tablet's home screen (an iPad reads it from here).
export const metadata = {
  title: "Cash Curry Kiosk",
  description: "Staff clock in and out at the branch.",
  appleWebApp: { capable: true, title: "Kiosk", statusBarStyle: "black" },
};

export default function ClockLayout({ children }) {
  return children;
}
