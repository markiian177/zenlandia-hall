# Зображення стандартного сценарію

Скопіюйте сюди вміст старої папки `images/` зі збереженням структури:

```
images/
  tymo.png  eliz.png  diana.png  farion.png  trump.png  yanuk.png  harris.png  placeholder.png
  flags/
    united_republic.png  royal_party.png  fillets_zenlandia.png  progressive_party.png
    socialist_party.png  federal_liberation.png  liberal_monarchy.png
```

Під час створення нового світу ці файли записуються в таблицю `assets` у файлі світу, тож сам світ
стає самодостатнім. Якщо файлу немає, програма показує запасний портрет (ініціали) або прапор
(колір партії зі штриховкою), а в журналі зазначається, скільки зображень імпортовано.
