# Harbor Analytics saved Canny API responses

All names, email addresses, IDs, URLs and content here are invented. The JSON
envelopes follow the published Canny API reference for boards, categories, tags,
posts and entries v1 and users, comments, votes, companies and status changes v2.
The board share credential field was excluded before saving. The URLs point to
example.com and do not identify live attachments. `source.json` is an example
Penny manifest with the synthetic owner's reviewed board and status settings.

The 241 vote rows include one repeated occurrence across pages. The hanging
merge is present as a summary on the surviving post, whose older post is absent
from the saved response. A closed post stays held with its mapped status;
historical changelog entries, companies and status events are counted as skips.
The source includes historical admin flags and no explicit subscription roster.

[Canny API reference](https://developers.canny.io/api-reference) ·
[Canny export guide](https://help.canny.io/en/articles/3889198-exporting-feedback)
