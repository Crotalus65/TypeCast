TypeCast 0.29.1
Windows x64 portable edition

TypeCast shows you all your fonts, lets you pick the right ones, keeps the
same set turned on across your PCs, and cleans up the fonts that Windows has
installed.

Upgrading from an earlier version

Do this on each of your PCs.

1. Quit TypeCast: right-click its icon next to the clock and choose Quit.
2. Copy the whole TypeCast folder to a safe place.
3. Extract this ZIP into the TypeCast folder. Replace the program files and
   keep the data folder. It holds your tags, notes and settings.
4. Start TypeCast.exe.

If you come from a version before 0.27.2, the first start reads all your
fonts again and takes longer than usual. Update every PC, because a PC with
such a version can still lose tag changes that it makes itself.

Fonts that were on stay on. If you come from a version before 0.26, your
collections and favorites become tags with the same names, and your old
profile is kept as data\state.before-0.26.json. To go back to the earlier
version, quit TypeCast and put the copied folder back.

If you come from ZFontManager, turn off Start with system in the old program
first, and update any shortcuts to ZFontManager.exe.

Starting on a new PC

1. Extract the whole ZIP to a folder on a local drive that you can write to.
   Keep TypeCast.exe, WebView2Loader.dll and portable.txt together.
2. Start TypeCast.exe and add the folder where you keep your fonts.
   TypeCast lists every font in it and in its subfolders. It never moves,
   renames, changes or deletes your files unless you tell it to.
3. Turn on a font with its switch. The first time, TypeCast asks for your
   synced folder. Read "The same fonts on all your PCs" below.

TypeCast uses the Microsoft Edge WebView2 Runtime, which is part of
Windows 11 and of up-to-date Windows 10 PCs.

On and off

Every font has one switch. On means on, on all your PCs. TypeCast copies the
font file into your synced folder, and every PC that uses that folder turns
it on. Off moves that copy to the Recycle Bin. Your own file stays where it
is. If the copy is the only one this PC knows of, TypeCast asks first.

- Active, in the sidebar, lists every font that other apps can use on this
  PC: first your own, then those of other programs, then those of Windows. A
  font that you turn off there leaves the list, and Undo brings it back. At
  the top, Active also shows files in the synced folder that need a look.
- Fonts that an earlier version turned on for one PC are marked "This PC
  only". Use the switch, or the button at the top of Active, to turn them on for
  all your PCs.
- A red OS marks the fonts that are part of Windows. They are always on.
- Other program marks the fonts that something else installed for all users,
  such as another font manager. TypeCast can't turn those off either. The
  next section says how to move them.
- If your folders hold two different files of the same font, open the font
  and choose Use this one. If they hold the separate styles and a variable
  font, the switch uses the separate styles. The variable font has its own
  switch in the list of styles.

Moving fonts over from another font manager

Fonts that another program put in C:\Windows\Fonts have no switch, because
only that program or Windows can take them out. To use them with TypeCast:

1. Open Filters, the funnel at the top, and choose Other programs.
2. Select the fonts that you want to move and don't have in a folder of your
   own yet. In the bar, open More and choose Copy files to a folder. Pick a
   folder that TypeCast lists.
3. Uninstall the fonts in the other program, or in Windows under Settings,
   Personalization, Fonts. Leave the fonts marked OS alone.
4. In TypeCast, they now have a switch. Turn on the ones you want.

Keep the originals in your own folders. The synced folder is only for the
copies that TypeCast makes of the fonts that are on.

Selecting fonts

Clicking a font shows its details. It never selects it. The checkbox selects
it, and so does Ctrl+click. Shift+click selects a range, and Ctrl+A
everything in the list.

There is one selection, and it goes with you from folder to folder. The bar
at the bottom has the same buttons everywhere: Turn on, Turn off, Tag,
Sample, Print, and More for copying files, saving a list and deleting.

If some of the selected fonts are not in the list in front of you, the bar
turns yellow and says which ones and where they are. Turn on, Tag and the
other buttons then ask before they do anything:

  All 5            includes the fonts you can't see
  Only the 3 here  leaves them alone

Show selected lists everything you have selected, so you can compare those
fonts and nothing else. Back returns to where you were. The selection ends
when you have turned fonts on or off, tagged, copied or deleted them. It
stays after Sample and Print.

The switch, + Tag, Sample and the menu on a font that isn't selected are
about that font alone.

Looking at a font

Type your own text in the box at the top. Ctrl+wheel changes its size. Empty
the box to see each font in its own name. The details show every style, five
sizes, the axes of a variable font, OpenType features, all characters, the
license, your notes and the files. The arrow keys move to the next font.

A button such as 8 styles, next to the switch, marks a family. The switch
turns on all eight. Click the button to see each style, with a switch of its
own. A single font has no such button. In the compact list, a family has the
number of its styles in bold.

Hiding a sample

Hide, next to Sample, is for fonts that you have to keep but don't want to
look at. It rolls up the sample of the whole family. The name, the tags and
the switch stay, and the button says Hidden. Click it again to bring the
sample back.

Hide works through a tag called Hidden, so it goes to your other PCs and into
the backup. Click the tag in the sidebar to list everything you have hidden.
To hide many fonts at once, select them, click Tag and choose Hidden. It
appears there once you have hidden a font. The compact list shows no samples,
so it has no such button.

Seeing a whole paragraph

Click Sample on a font. A window shows a paragraph in that font, whether the
font is on or not.

- Type or paste your own text right on the page. Or click Load text file and
  say how many words to take from the start of it. TypeCast reads plain text
  (.txt), not Word documents. In Word, choose Save As, Plain Text.
- Choose the point size at the top left, or hold Ctrl and turn the wheel.
  12 pt is as large as in Word at 100%. The lines are as long as on a letter
  page with one-inch margins.
- The arrow keys, or the buttons at the top, go to the next font in the list.
  The text, the size and the style stay the same.
- The checkbox, or the space bar, selects the font in front of you. The
  switch turns it on.
- An empty box stands for a character that the font lacks. The line at the
  bottom lists them.

To choose between a few fonts, select them and click Sample in the bar. The
arrow keys then go through those fonts and no others.

TypeCast remembers your paragraph on this PC until you choose another one.
Standard text brings back the one that TypeCast came with.

Tags

Click + Tag on a font, or Tag in the bar for all selected fonts. Type a name
and press Enter. A tag can be on

- a family: every style, wherever its files are,
- one file: it follows the file when you move or rename it,
- a folder: every font in it, now and later. Point at a folder in the
  sidebar and click the tag.

Click a tag in the sidebar to see its fonts. Tags work together with
folders: with a folder open, you see the fonts in that folder that have the
tag. The pencil renames, recolors or deletes a tag.

Printing sample pages

Select fonts and choose Print, or press Ctrl+P. With nothing selected, you
get the list in front of you. Choose one page per family, one per style, or
only the styles you pick. Pages are US Letter. A variable font is shown at
its regular weight.

The paragraph on the page is the one from the Sample window, at the same
size and with the same line breaks. You can change it in either place. If it
is too long for the page, TypeCast prints as much as fits.

If a page needs attention, for example because a font lacks a character,
TypeCast says so before it opens the print window. For a PDF, choose
Microsoft Print to PDF as the printer. Each page shows the path of the font
file, so look the pages over before you share them.

The same fonts on all your PCs

1. In OneDrive, kDrive or another sync app, make one folder just for the
   fonts that are on, for example OneDrive\Fonts on. Do not use the folder
   with your whole library, because everything in the synced folder is on.
2. Choose that folder in TypeCast: Settings, Synced folder.
3. On your other PCs, choose the same folder once. Its path may differ.

The sync app moves the files between your PCs. TypeCast asks Windows to keep
the folder on each PC ("Always keep on this device"), so new fonts arrive by
themselves. If your sync app doesn't support that, make the folder available
offline there.

A PC picks up changes while TypeCast runs. That is why TypeCast starts with
Windows once you have chosen a synced folder. It waits next to the clock,
also after you close its window. You can turn this off in Settings.

Your tags travel in the same folder, in the file TypeCast-Tags.json. Tags on
folders outside the synced folder stay on the PC where you set them.

To move to another sync app, choose Change in Settings and pick a folder
there. TypeCast offers to copy your fonts over. Then choose the new folder
on your other PCs.

Deleting

Delete always asks first and lists the files. They go to the Windows Recycle
Bin. Fonts that an earlier version kept in its own Trash are listed in
Settings, where you can put them back.

Cleaning up the installed fonts

Clean fonts, above Settings in the sidebar, opens a window of its own. It
looks at the fonts that Windows has installed, and at the two Windows font
folders: C:\Windows\Fonts, for all users, and your own, under
%LOCALAPPDATA%\Microsoft\Windows\Fonts. Looking changes nothing, except
that a file which was still in use during an earlier fix is deleted now.

What it finds comes in three groups.

- Safe to fix. These are checked for you. Entries for files that are gone,
  damaged files, the same font installed twice and spare copies of fonts
  that are installed.
- You choose. Nothing here is checked for you. Two versions of one font, a
  family installed both as TrueType and as OpenType or both as a variable font
  and as separate styles, fonts installed from a passing place such as your
  Downloads folder, fonts that Windows hasn't loaded, and fonts that another
  program brought along. Open Compare to see the files side by side, each in
  its own letters, and pick the one to keep.
- For your information. Nothing here is changed.

To fix, check the problems and click Fix. TypeCast lists every change and
waits for you to confirm. If something changes for all users, Windows asks
for your approval. If you say no, nothing is changed.

Undo last fix takes back the newest fix. Click it again for the one before.
Files that a fix takes away are not deleted. They go to a quarantine on this
PC, outside the TypeCast folder and outside your synced folder. When you are
sure, Clear cleaned fonts deletes them for good, and those fixes can't be
undone after that.

Don't list this again, under a problem's details, hides it. Tools, Ignored
problems brings it back.

Under Tools:

- Check fonts before installing. Choose a folder, and see for each font
  whether it is new, installed already, installed in another version or
  broken.
- Find doubles in a folder. Choose a folder to see identical files, and fonts
  that are there in several versions. Nothing is checked for you. Check what
  you don't need and click Set aside. One copy of each set of identical files
  always stays, and a font installed from that folder can't be moved. Choose
  your font library or a part of it. A folder that holds Windows' own font
  folders, such as your whole user folder, is refused.
- Clear font caches. For when a program shows old, missing or garbled fonts.
  Windows asks for approval. Restart the computer afterwards.

The cleaner leaves alone the fonts that came with Windows, Adobe's own fonts,
your synced folder and the fonts that you have switched off in TypeCast.

Export report saves what was found as a text file.

Backup

Settings, Save backup writes your tags and notes to one file. Add from
backup adds them to what you have. It also reads files from earlier versions
and from ZFontManager. If your fonts are on another drive letter now,
TypeCast offers to move the folder tags along. Fonts are not in the backup.

TypeCast also keeps a spare copy of your tags, notes and settings, from
before the last change. If the file is ever damaged, for example after a
power failure, TypeCast says so when it starts and offers the spare copy.

Where did it go?

  Compare             Select fonts, then Sample, Show selected or Print
  Activate            The switch, now for all PCs
  Activate for now    Turn it on, and off again later
  Synced folder page  Active, in the sidebar
  On, in the sidebar  Active, in the same place
  Collections         Tags
  Favorites           The tag Favorites
  Trash               The Windows Recycle Bin
  Library folder      Any folder you add

Cards, covers, the waterfall view, specimen images, sounds, themes, the tour
and the nine other languages are gone.

Good to know

- TypeCast doesn't go online. It has no updater, no web fonts and no
  accounts. Your sync app and Windows do their own work.
- Programs that are open may need a restart to see a font you just turned on.
- Fonts are turned on for your Windows account only. Windows gets its own
  copies in %LOCALAPPDATA%\Microsoft\Windows\Fonts\ZFM-Local.
- TypeCast reads local drives only, not network drives. Fonts that your sync
  app keeps online only can't be shown. TypeCast tells you how many there
  are, and has them downloaded if you want.
- To remove TypeCast from a PC, choose Settings, Stop. That turns the synced
  fonts off there, and TypeCast no longer starts with Windows. Then quit
  TypeCast and delete its folder.

TypeCast is a modified Windows edition of ZFontManager by TheHolyOneZ
(https://github.com/TheHolyOneZ/ZFontManager). It is not an official
release. Crotalus65 directs this version. The changes were written by AI
assistants: Claude, ChatGPT and Kimi. Report problems with TypeCast at
https://github.com/Crotalus65/TypeCast/issues, not to the original project.

TypeCast is free software under the GNU General Public License, version 3.
See LICENSE and THIRD-PARTY-NOTICES.txt. The source code comes separately, as
TypeCast-0.29.1-Source.zip.
