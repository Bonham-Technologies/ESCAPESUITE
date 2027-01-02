---
"@escapesuite/craft": patch
---

CRAFT no longer leaves Record switched off with "Not enough storage space left" after a recording's temporary copy has been cleaned up. On a nearly full device it measured the free space before the cleanup had finished and did not check again. Record is still refused when there really is too little room.
