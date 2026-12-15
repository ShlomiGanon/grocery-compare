import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { router } from 'expo-router';
import { errorText, num, placeName, type MeResponse, type RankingMode, type SettingsResponse } from '@grocery/client';
import { useAppState } from '../../../state/app-state';
import { canSubmitCredentials, LOGOUT_PATCH, RADIUS, ratioShown, signedInNote, stepRadius, stepRatio, stepWeight, weightText } from '../../../logic/preferences';
import { Button, CardBody, Field, Notice, Row, Screen, Section, Segmented, Separator, Stepper, Txt, styles } from '../../../ui/components';
import { space, useColors } from '../../../ui/theme';

const MODES: Array<{ id: RankingMode; label: string }> = [
  { id: 'cheapest', label: 'הכי זול' },
  { id: 'nearest', label: 'הכי קרוב' },
  { id: 'balanced', label: 'משוקלל' },
];

/** sign up / log in (anonymous use needs neither); logging in carries this device's baskets and settings into the account */
function SignIn({ onSignedIn }: { onSignedIn: (me: MeResponse, note: string) => void }) {
  const { api } = useAppState();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(mode: 'register' | 'login') {
    setBusy(true);
    setError(null);
    try {
      const r = mode === 'register' ? await api.register({ email: email.trim(), password }) : await api.login({ email: email.trim(), password });
      setPassword('');
      onSignedIn(r.user, signedInNote(mode, r));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const ready = !busy && canSubmitCredentials(email, password);
  return (
    <Section title="כניסה לחשבון" footer="אפשר להשתמש באפליקציה ללא הרשמה. עם חשבון, הסלים וההעדפות זמינים בכל מכשיר.">
      <CardBody>
        {error ? <Notice tone="err">{error}</Notice> : null}
        <Txt variant="subheadline">אימייל</Txt>
        <Field value={email} onChangeText={setEmail} accessibilityLabel="אימייל" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} textContentType="emailAddress" autoComplete="email" />
        <Txt variant="subheadline">סיסמה (לפחות 8 תווים)</Txt>
        <Field value={password} onChangeText={setPassword} accessibilityLabel="סיסמה, לפחות 8 תווים" secureTextEntry textContentType="password" autoComplete="password" autoCapitalize="none" />
        <View style={styles.noticeAction}>
          <Button kind="primary" label="התחברות" onPress={() => void submit('login')} disabled={!ready} />
          <Button label="הרשמה" onPress={() => void submit('register')} disabled={!ready} />
        </View>
      </CardBody>
    </Section>
  );
}

export default function AccountScreen() {
  const { api, rankingMode, radiusKm, distanceWeight, includeUnlocated, borrowedPriceRatio, location, clubs, update, reloadPreferences } = useAppState();
  const c = useColors();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);

  useEffect(() => {
    api.me().then(setMe).catch(() => setMe(null));
    api.settings().then(setSettings).catch(() => setSettings(null));
  }, [api]);
  const signedIn = !!me && !me.isAnonymous;

  async function logout() {
    await api.logout();
    update(LOGOUT_PATCH);
    setNote('התנתקתם. הסל נשאר במכשיר הזה.');
    setMe(null);
    api.me().then(setMe).catch(() => undefined);
  }

  const range = settings?.borrowedPriceRatio;
  const ratio = range ? ratioShown(borrowedPriceRatio, range) : null;

  return (
    <Screen>
      {note ? (
        <Notice tone="info" testID="account-note">
          {note}
        </Notice>
      ) : null}

      {signedIn ? (
        <Section title="מחובר">
          <Row icon="person" title="אימייל" value={me!.email ?? ''} testID="signed-in" />
        </Section>
      ) : (
        <SignIn
          onSignedIn={(u, text) => {
            setMe(u);
            setNote(text);
            void reloadPreferences(); // the account's (merged) preferences replace this device's
          }}
        />
      )}

      <Section title="מיקום ומועדונים">
        <Row icon="pin" title="מיקום" value={location ? placeName(location) : 'לא נבחר'} disclosure onPress={() => router.push('/location')} />
        <Separator />
        <Row icon="clubs" title="מועדוני לקוחות" value={clubs.length > 0 ? `${clubs.length} נבחרו` : 'ללא'} disclosure onPress={() => router.push('/clubs')} />
      </Section>

      <Section title="העדפות" footer={`ההעדפות נשמרות אוטומטית${signedIn ? ' בחשבון ומופיעות בכל מכשיר שתתחברו ממנו' : ' במכשיר הזה'}, והתוצאות מתעדכנות לפיהן.`}>
        <CardBody>
          <Txt variant="subheadline">סדר התוצאות</Txt>
          <Segmented options={MODES} value={rankingMode} onChange={(m) => update({ rankingMode: m })} label="סדר התוצאות" testID="account-ranking" />
        </CardBody>
        <Separator />
        <View style={styles.row}>
          <Txt style={styles.grow}>טווח חיפוש</Txt>
          <Stepper label="טווח חיפוש" valueText={`${radiusKm} ק״מ`} onStep={(d) => update({ radiusKm: stepRadius(radiusKm, d) })} canDecrease={radiusKm > RADIUS.min} canIncrease={radiusKm < RADIUS.max} />
        </View>
        <Separator />
        <View style={[styles.row, { flexWrap: 'wrap' }]}>
          <View style={[styles.grow, { minWidth: 140 }]}>
            <Txt>מחיר מול מרחק</Txt>
            <Txt variant="footnote" tone="secondaryLabel">
              {rankingMode === 'balanced' ? 'קובע את סדר התוצאות במצב "משוקלל".' : 'משפיע רק כשבוחרים בסדר "משוקלל".'}
            </Txt>
          </View>
          <Stepper label="משקל המרחק" valueText={weightText(distanceWeight)} onStep={(d) => update({ distanceWeight: stepWeight(distanceWeight, d) })} canDecrease={distanceWeight > 0} canIncrease={distanceWeight < 1} decreaseLabel="יותר משקל למחיר" increaseLabel="יותר משקל למרחק" />
        </View>
        <Separator />
        <View style={styles.row}>
          <View style={styles.grow}>
            <Txt>לכלול סניפים שמיקומם לא ידוע</Txt>
            <Txt variant="footnote" tone="secondaryLabel">
              מוצגים ברשימה נפרדת, לפי מחיר בלבד{settings ? ` (עד ${settings.unlocatedStores.maxPerComparison} בכל השוואה)` : ''}.
            </Txt>
          </View>
          <Switch value={includeUnlocated} onValueChange={(v) => update({ includeUnlocated: v })} accessibilityLabel="לכלול סניפים שמיקומם לא ידוע" trackColor={{ true: c.tint }} />
        </View>
      </Section>

      <Section title="מחירים חריגים מסניף אחר" footer="כשסניף לא מפרסם מחיר, המקור משלים מחיר מסניף אחר של הרשת. מחיר כזה שגבוה פי כמה מהמחיר שהחנויות עצמן גובות על אותו מוצר נחשב לא אמין, והמוצר נחשב חסר באותו סניף.">
        {range ? (
          <>
            <View style={styles.row}>
              <View style={styles.grow}>
                <Txt>סף</Txt>
                {borrowedPriceRatio === null ? (
                  <Txt variant="footnote" tone="secondaryLabel">
                    ברירת המחדל של השרת
                  </Txt>
                ) : null}
              </View>
              <Stepper label="סף מחיר חריג מסניף אחר" valueText={ratio === null ? 'כבוי' : `פי ${num(ratio)}`} onStep={(d) => update({ borrowedPriceRatio: stepRatio(borrowedPriceRatio, range, d) })} decreaseLabel="מחמיר יותר" increaseLabel="מקל יותר" testID="ratio-stepper" />
            </View>
            {borrowedPriceRatio !== null ? (
              <>
                <Separator />
                <Row title={`חזרה לברירת המחדל (${range.default === 0 ? 'כבוי' : `פי ${num(range.default)}`})`} onPress={() => update({ borrowedPriceRatio: null })} />
              </>
            ) : null}
          </>
        ) : (
          <CardBody>
            <Txt tone="secondaryLabel">{settings === null ? 'טוען הגדרות… (בלי חיבור לשרת ההשוואה משתמשת בברירת המחדל שלו)' : ''}</Txt>
          </CardBody>
        )}
      </Section>

      {/* destructive: its own group at the end, red text, never the filled primary button */}
      {signedIn ? (
        <Section style={{ marginTop: space.s }}>
          <Row icon="logout" title="התנתקות" destructive onPress={() => void logout()} testID="logout" />
        </Section>
      ) : null}
    </Screen>
  );
}
