import { Redirect } from 'expo-router';

/** the app's start URL ("/", a browser's address or a plain deep link) opens the first tab, השוואה; the tabs live at /compare, /basket, /account */
export default function Index() {
  return <Redirect href="/compare" />;
}
