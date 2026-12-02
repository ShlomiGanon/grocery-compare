import { redirect } from 'next/navigation';

/** the results moved to the home page in v0.7; old links and bookmarks land there */
export default function ResultsRedirect() {
  redirect('/');
}
