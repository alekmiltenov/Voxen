# Everyday phrases

`common.txt` holds 4722 short messages, one per line. Voxen counts which words follow each other in them, so that
useful suggestions appear from the first day, with or without the language model, on the server and in the browser.
Add a line to teach every user a new phrase.

The messages come from [A Crowdsourced Corpus of AAC-like Communications](https://aactext.org/imagine/) by
Keith Vertanen and Per Ola Kristensson, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Workers wrote what they would say if they used a communication device. Changes: the training part only, without
punctuation, repaired apostrophes, and no lines with numbers, names, typos, swear words or thoughts of death.

> Keith Vertanen and Per Ola Kristensson. *The Imagination of Crowds: Conversational AAC Language Modeling using
> Crowdsourcing and Large Data Sources.* EMNLP 2011, pages 700-711.

## How good are the suggestions?

Measured on 2027-01-01 with 300 random messages from the test part of the same collection, which was not used to choose
any setting. For each of the 1221 words after the first word of a message, Voxen got the words before it. Counted is how
often the right word was among the suggestions the person sees, if Voxen does not know that person yet. **Speak** shows 8
words, and the **Keyboard** shows 4.

57 of these messages are also in `common.txt`, because different people wrote the same. So they are counted apart:

| | Messages | Speak | Keyboard, nothing typed | Keyboard, one letter typed |
| --- | --- | --- | --- | --- |
| **New messages** | 243 | **57.3%** | 46.1% | **82.7%** |
| without the language model, as in the browser | 243 | 51.2% | 40.4% | 73.8% |
| Messages that are in `common.txt` | 57 | 90.3% | 77.7% | 99.4% |
| All of them | 300 | 62.0% | 50.6% | 85.1% |

Words of a single letter count as right once that letter is typed. People who really use a communication aid may write
differently from the people who wrote these messages.
