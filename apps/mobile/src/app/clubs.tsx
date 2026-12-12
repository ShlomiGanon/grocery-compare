import { useEffect, useState } from 'react';
import { ActivityIndicator, Switch, View } from 'react-native';
import type { ClubsResponse } from '@grocery/client';
import { useAppState } from '../state/app-state';
import { SheetHeader } from '../features/sheet-header';
import { clubStateSentence } from '../logic/results';
import { CardBody, Notice, Screen, Section, Separator, Txt, styles } from '../ui/components';
import { useColors } from '../ui/theme';

/** the last answer of this session: shown at once when the sheet opens again, then refreshed */
let cached: ClubsResponse | null = null;

/** the loyalty-clubs sheet: which clubs can be chosen (one sentence per chain's club data), and which chains have none */
export default function ClubsSheet() {
  const { api, clubs, update } = useAppState();
  const c = useColors(true);
  const [info, setInfo] = useState<ClubsResponse | null>(cached);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api
      .clubs()
      .then((r) => {
        cached = r;
        setInfo(r);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [api]);

  // a club saved earlier that can no longer be chosen is dropped, not kept invisibly
  useEffect(() => {
    if (!info) return;
    const valid = clubs.filter((id) => info.items.some((x) => x.id === id));
    if (valid.length !== clubs.length) update({ clubs: valid });
  }, [info, clubs, update]);

  const toggle = (id: string) => update({ clubs: clubs.includes(id) ? clubs.filter((x) => x !== id) : [...clubs, id] });
  const chainOf = (chainId: string) => info?.chains.find((x) => x.chainId === chainId);
  const withoutData = info?.chains.filter((x) => !x.clubData) ?? [];

  return (
    <View style={{ flex: 1 }}>
      <SheetHeader title="מועדוני לקוחות" />
      <Screen inSheet>
        {failed && !info ? (
          <Notice testID="clubs-failed">לא ניתן לטעון כרגע את נתוני המועדונים, ולכן ההשוואה תחושב בלי הנחות מועדון.</Notice>
        ) : !info ? (
          <ActivityIndicator color={c.secondaryLabel} accessibilityLabel="טוען מועדונים" />
        ) : info.items.length === 0 ? (
          <Notice testID="no-clubs-note">למקור המחירים הנוכחי אין נתוני מועדון לקוחות לאף רשת, ולכן המחירים מוצגים בלי הנחות מועדון.</Notice>
        ) : (
          <>
            {info.demo ? <Notice testID="clubs-demo-note">נתוני דמו: המועדונים והמבצעים כאן הם נתוני הדגמה, לא מחירים אמיתיים.</Notice> : null}
            <Section inSheet footer="מחיר מועדון נכלל רק כשהרשת מפרסמת אותו, ורק עבור מועדונים שסימנתם.">
              {info.items.map((club, i) => {
                const sentence = clubStateSentence(chainOf(club.chainId)?.clubDeals);
                return (
                  <View key={club.id}>
                    {i > 0 ? <Separator inSheet /> : null}
                    <View style={styles.row}>
                      <View style={styles.grow}>
                        <Txt>{club.nameHe}</Txt>
                        <Txt variant="footnote" tone="secondaryLabel" testID="club-state">
                          {sentence}
                        </Txt>
                      </View>
                      <Switch value={clubs.includes(club.id)} onValueChange={() => toggle(club.id)} accessibilityLabel={club.nameHe} accessibilityHint={sentence} trackColor={{ true: c.tint }} />
                    </View>
                  </View>
                );
              })}
            </Section>
            {withoutData.length > 0 ? (
              <Section inSheet title="רשתות ללא נתוני מועדון">
                <CardBody>
                  {withoutData.map((x) => (
                    <Txt key={x.chainId} variant="subheadline" tone="secondaryLabel" testID="no-club-data-chains">
                      {x.chainName} — אין נתוני מועדון לרשת זו
                    </Txt>
                  ))}
                </CardBody>
              </Section>
            ) : null}
          </>
        )}
      </Screen>
    </View>
  );
}
