<?php
/**
 * Generate a genuine Word DOCX attendance sheet for a ROTC training formation.
 * The document contains one landscape, print-ready page per platoon and follows
 * the supplied ADSSU ROTC Training Formation Attendance Sheet reference.
 *
 * A small ZIP writer is included so the endpoint does not depend on the optional
 * PHP ZipArchive extension. The package uses standard stored ZIP entries.
 */

require_once __DIR__ . '/attendance-export-workbook.php';

function attendance_docx_escape($value) {
    $value = (string)($value ?? '');
    $clean = preg_replace('/[^\x{9}\x{A}\x{D}\x{20}-\x{D7FF}\x{E000}-\x{FFFD}\x{10000}-\x{10FFFF}]/u', '', $value);
    if ($clean !== null) $value = $clean;
    return htmlspecialchars($value, ENT_XML1 | ENT_QUOTES, 'UTF-8');
}

function attendance_docx_run($text, $options = []) {
    $font = attendance_docx_escape($options['font'] ?? 'Arial');
    $size = max(12, (int)round(((float)($options['size'] ?? 9)) * 2));
    $color = preg_replace('/[^A-Fa-f0-9]/', '', (string)($options['color'] ?? '111111'));
    if (strlen($color) !== 6) $color = '111111';
    $rPr = '<w:rPr><w:rFonts w:ascii="' . $font . '" w:hAnsi="' . $font . '" w:eastAsia="' . $font . '"/>';
    if (!empty($options['bold'])) $rPr .= '<w:b/><w:bCs/>';
    if (!empty($options['italic'])) $rPr .= '<w:i/><w:iCs/>';
    if (!empty($options['underline'])) $rPr .= '<w:u w:val="single"/>';
    $rPr .= '<w:color w:val="' . $color . '"/><w:sz w:val="' . $size . '"/><w:szCs w:val="' . $size . '"/></w:rPr>';
    $text = (string)($text ?? '');
    $space = (preg_match('/^\s|\s$|\s{2,}/u', $text) ? ' xml:space="preserve"' : '');
    return '<w:r>' . $rPr . '<w:t' . $space . '>' . attendance_docx_escape($text) . '</w:t></w:r>';
}

function attendance_docx_paragraph($runs, $options = []) {
    $align = $options['align'] ?? 'left';
    if (!in_array($align, ['left', 'center', 'right', 'both'], true)) $align = 'left';
    $before = max(0, (int)($options['before'] ?? 0));
    $after = max(0, (int)($options['after'] ?? 0));
    $line = max(160, (int)($options['line'] ?? 220));
    $pPr = '<w:pPr><w:jc w:val="' . $align . '"/><w:spacing w:before="' . $before . '" w:after="' . $after . '" w:line="' . $line . '" w:lineRule="auto"/>';
    if (!empty($options['keepNext'])) $pPr .= '<w:keepNext/>';
    $pPr .= '</w:pPr>';
    $xmlRuns = '';
    foreach ((array)$runs as $run) {
        if (is_array($run)) {
            $xmlRuns .= attendance_docx_run($run['text'] ?? '', $run);
        } else {
            $xmlRuns .= attendance_docx_run($run, $options);
        }
    }
    if ($xmlRuns === '') $xmlRuns = '<w:r><w:rPr><w:sz w:val="2"/></w:rPr><w:t></w:t></w:r>';
    return '<w:p>' . $pPr . $xmlRuns . '</w:p>';
}

function attendance_docx_page_break() {
    return '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>';
}

function attendance_docx_borders($color = '555555', $size = 5) {
    $edge = '<w:top w:val="single" w:sz="' . $size . '" w:space="0" w:color="' . $color . '"/>'
        . '<w:left w:val="single" w:sz="' . $size . '" w:space="0" w:color="' . $color . '"/>'
        . '<w:bottom w:val="single" w:sz="' . $size . '" w:space="0" w:color="' . $color . '"/>'
        . '<w:right w:val="single" w:sz="' . $size . '" w:space="0" w:color="' . $color . '"/>';
    return '<w:tblBorders>' . $edge
        . '<w:insideH w:val="single" w:sz="' . $size . '" w:space="0" w:color="' . $color . '"/>'
        . '<w:insideV w:val="single" w:sz="' . $size . '" w:space="0" w:color="' . $color . '"/>'
        . '</w:tblBorders>';
}

function attendance_docx_cell($width, $content, $options = []) {
    $tcPr = '<w:tcPr><w:tcW w:w="' . (int)$width . '" w:type="dxa"/>';
    if (!empty($options['fill'])) {
        $fill = preg_replace('/[^A-Fa-f0-9]/', '', (string)$options['fill']);
        if (strlen($fill) === 6) $tcPr .= '<w:shd w:val="clear" w:color="auto" w:fill="' . $fill . '"/>';
    }
    if (!empty($options['vAlign'])) $tcPr .= '<w:vAlign w:val="' . attendance_docx_escape($options['vAlign']) . '"/>';
    if (!empty($options['gridSpan'])) $tcPr .= '<w:gridSpan w:val="' . (int)$options['gridSpan'] . '"/>';
    if (!empty($options['noWrap'])) $tcPr .= '<w:noWrap/>';
    $top = (int)($options['marginTop'] ?? 45);
    $bottom = (int)($options['marginBottom'] ?? 45);
    $left = (int)($options['marginLeft'] ?? 55);
    $right = (int)($options['marginRight'] ?? 55);
    $tcPr .= '<w:tcMar><w:top w:w="' . $top . '" w:type="dxa"/><w:left w:w="' . $left . '" w:type="dxa"/><w:bottom w:w="' . $bottom . '" w:type="dxa"/><w:right w:w="' . $right . '" w:type="dxa"/></w:tcMar></w:tcPr>';
    return '<w:tc>' . $tcPr . $content . '</w:tc>';
}

function attendance_docx_table($widths, $rows, $options = []) {
    $totalWidth = array_sum($widths);
    $tblPr = '<w:tblPr><w:tblW w:w="' . $totalWidth . '" w:type="dxa"/><w:tblLayout w:type="fixed"/>';
    if (!empty($options['borders'])) $tblPr .= attendance_docx_borders($options['borderColor'] ?? '555555', (int)($options['borderSize'] ?? 5));
    else $tblPr .= '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>';
    $tblPr .= '<w:tblCellMar><w:top w:w="35" w:type="dxa"/><w:left w:w="55" w:type="dxa"/><w:bottom w:w="35" w:type="dxa"/><w:right w:w="55" w:type="dxa"/></w:tblCellMar></w:tblPr>';
    $grid = '<w:tblGrid>';
    foreach ($widths as $width) $grid .= '<w:gridCol w:w="' . (int)$width . '"/>';
    $grid .= '</w:tblGrid>';
    $body = '';
    foreach ($rows as $row) {
        $height = (int)($row['height'] ?? 280);
        $trPr = '<w:trPr><w:trHeight w:val="' . $height . '" w:hRule="atLeast"/><w:cantSplit/>';
        if (!empty($row['repeat'])) $trPr .= '<w:tblHeader w:val="true"/>';
        $trPr .= '</w:trPr>';
        $cells = '';
        foreach ($row['cells'] as $index => $cell) {
            $cellOptions = $cell['options'] ?? [];
            $cells .= attendance_docx_cell($widths[$index] ?? 1000, $cell['content'] ?? '', $cellOptions);
        }
        $body .= '<w:tr>' . $trPr . $cells . '</w:tr>';
    }
    return '<w:tbl>' . $tblPr . $grid . $body . '</w:tbl>';
}

function attendance_docx_image_paragraph($widthEmu, $heightEmu) {
    return '<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="0" w:after="0" w:line="240"/></w:pPr>'
        . '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
        . '<wp:extent cx="' . (int)$widthEmu . '" cy="' . (int)$heightEmu . '"/>'
        . '<wp:effectExtent l="0" t="0" r="0" b="0"/>'
        . '<wp:docPr id="1" name="ADSSU ROTC Unit Seal" descr="Agusan del Sur State University ROTC Unit seal"/>'
        . '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
        . '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        . '<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="adssu-rotc-logo-export.png"/><pic:cNvPicPr/></pic:nvPicPr>'
        . '<pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
        . '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' . (int)$widthEmu . '" cy="' . (int)$heightEmu . '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
        . '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
}

function attendance_docx_build_print_page($schedule, $group, $logoAvailable) {
    $navy = '203D67';
    $formationName = (string)($schedule['activity_name'] ?? 'Training Formation');
    $trainingDate = substr((string)($schedule['training_date'] ?? ''), 0, 10);
    $start = !empty($schedule['start_time']) ? substr((string)$schedule['start_time'], 0, 5) : '';
    $end = !empty($schedule['end_time']) ? substr((string)$schedule['end_time'], 0, 5) : '';
    $timeRange = ($start !== '' || $end !== '') ? trim($start . ' - ' . $end, ' -') : 'Not specified';
    $location = trim((string)($schedule['location'] ?? '')) ?: 'Not specified';
    $scope = (string)($schedule['export_scope_label'] ?? ((($schedule['platoon_id'] ?? null) === null) ? 'All platoons' : ('Scheduled for ' . (($schedule['scheduled_platoon_name'] ?? '') ?: 'one platoon'))));

    $logoWidth = 868680; // 0.95 inch
    $logoHeight = 868680;
    $headerRows = [[
        'height' => 1460,
        'cells' => [
            [
                'content' => $logoAvailable ? attendance_docx_image_paragraph($logoWidth, $logoHeight) : attendance_docx_paragraph('ADSSU', ['size' => 20, 'bold' => true, 'align' => 'center']),
                'options' => ['vAlign' => 'center', 'marginTop' => 0, 'marginBottom' => 0, 'marginLeft' => 0, 'marginRight' => 100],
            ],
            [
                'content' => attendance_docx_paragraph('AGUSAN DEL SUR STATE UNIVERSITY', ['size' => 16, 'bold' => true, 'line' => 260, 'after' => 0])
                    . attendance_docx_paragraph('DEPARTMENT OF MILITARY SCIENCE AND TACTICS', ['size' => 11, 'line' => 230])
                    . attendance_docx_paragraph('ADSSU ROTC UNIT', ['size' => 11, 'bold' => true, 'line' => 230])
                    . attendance_docx_paragraph('San Francisco, Agusan del Sur', ['size' => 10, 'line' => 220]),
                'options' => ['vAlign' => 'center', 'marginTop' => 0, 'marginBottom' => 0, 'marginLeft' => 0, 'marginRight' => 0],
            ],
        ],
    ]];
    $content = attendance_docx_table([1750, 13082], $headerRows) . attendance_docx_paragraph('', ['after' => 30, 'line' => 120]);
    $content .= attendance_docx_paragraph('ADSSU ROTC', ['size' => 16, 'bold' => true, 'color' => $navy, 'align' => 'center', 'line' => 260]);
    $content .= attendance_docx_paragraph('TRAINING FORMATION ATTENDANCE SHEET', ['size' => 14, 'bold' => true, 'align' => 'center', 'line' => 260, 'after' => 55]);

    $metaContent = attendance_docx_paragraph([
        ['text' => 'Training formation: ' . $formationName . '  |  Date: ' . $trainingDate . '  |  Time: ' . $timeRange, 'bold' => true, 'size' => 10],
    ], ['align' => 'center', 'line' => 235]);
    $metaContent .= attendance_docx_paragraph('Location: ' . $location . '  |  Export scope: ' . $scope, ['size' => 10, 'italic' => true, 'color' => '555555', 'align' => 'center', 'line' => 235]);
    $metaRow = [[
        'height' => 660,
        'cells' => [[
            'content' => $metaContent,
            'options' => ['vAlign' => 'center', 'marginTop' => 35, 'marginBottom' => 35, 'marginLeft' => 90, 'marginRight' => 90],
        ]],
    ]];
    $content .= attendance_docx_table([14832], $metaRow, ['borders' => true, 'borderColor' => '777777', 'borderSize' => 5]);

    $displayPlatoon = strtoupper(trim((string)($group['name'] ?? 'PLATOON')));
    if (stripos($displayPlatoon, 'PLATOON') === false && stripos($displayPlatoon, 'UNASSIGNED') === false) $displayPlatoon .= ' PLATOON';
    $content .= attendance_docx_paragraph($displayPlatoon, ['size' => 17, 'bold' => true, 'color' => $navy, 'align' => 'left', 'before' => 65, 'after' => 55, 'line' => 270, 'keepNext' => true]);

    $headers = ['No.', 'Student ID', 'Cadet Name', 'Course / Year', 'QR Time' . "\n" . 'Recorded', 'IN Time', 'OUT Time', 'Status'];
    $widths = [740, 1900, 2900, 1850, 1950, 1800, 1800, 1892];
    $tableRows = [];
    $headerCells = [];
    foreach ($headers as $index => $heading) {
        $parts = explode("\n", $heading);
        $runs = [];
        foreach ($parts as $partIndex => $part) {
            if ($partIndex > 0) $runs[] = ['text' => ' ', 'size' => 9];
            $runs[] = ['text' => $part, 'bold' => true, 'size' => 9, 'color' => 'FFFFFF'];
        }
        $headerCells[] = [
            'content' => attendance_docx_paragraph($runs, ['align' => 'center', 'line' => 205]),
            'options' => ['fill' => $navy, 'vAlign' => 'center', 'marginTop' => 48, 'marginBottom' => 48, 'marginLeft' => 40, 'marginRight' => 40],
        ];
    }
    $tableRows[] = ['height' => 510, 'repeat' => true, 'cells' => $headerCells];

    $counts = ['Present' => 0, 'Late' => 0, 'Absent' => 0, 'Excused' => 0, 'Not Recorded' => 0, 'Not Scheduled' => 0];
    $rows = array_values($group['rows'] ?? []);
    foreach ($rows as $index => $cadet) {
        $status = trim((string)($cadet['export_status'] ?? 'Not Recorded')) ?: 'Not Recorded';
        if (isset($counts[$status])) $counts[$status]++;
        $course = trim((string)($cadet['course'] ?? ''));
        $year = trim((string)($cadet['year_level'] ?? ''));
        $courseYear = $course !== '' && $year !== '' ? ($course . ' / ' . $year) : ($course !== '' ? $course : $year);
        $cadetName = trim((string)($cadet['last_name'] ?? '') . ', ' . (string)($cadet['first_name'] ?? ''), ' ,');
        $values = [
            (string)($index + 1),
            (string)($cadet['student_id'] ?? ''),
            $cadetName,
            $courseYear,
            attendance_export_qr_time($cadet),
            attendance_export_time_only($cadet['first_in'] ?? null),
            attendance_export_time_only($cadet['last_out'] ?? null),
            $status,
        ];
        $cells = [];
        foreach ($values as $cellIndex => $value) {
            $color = '111111';
            $bold = false;
            if ($cellIndex === 7) {
                $bold = true;
                if (strtolower($status) === 'present') $color = '27633E';
                elseif (in_array(strtolower($status), ['late', 'absent'], true)) $color = '8C3535';
                elseif (strtolower($status) === 'excused') $color = '8A6A24';
                elseif (strtolower($status) === 'not scheduled') $color = '6B7280';
            }
            $align = $cellIndex === 2 ? 'left' : 'center';
            $cells[] = [
                'content' => attendance_docx_paragraph([
                    ['text' => $value, 'size' => 8.5, 'bold' => $bold, 'color' => $color],
                ], ['align' => $align, 'line' => 200]),
                'options' => ['vAlign' => 'center', 'marginTop' => 27, 'marginBottom' => 27, 'marginLeft' => ($cellIndex === 2 ? 75 : 35), 'marginRight' => 35, 'noWrap' => in_array($cellIndex, [0, 1, 4, 5, 6, 7], true)],
            ];
        }
        $tableRows[] = ['height' => 280, 'cells' => $cells];
    }

    if (count($rows) === 0) {
        $tableRows[] = ['height' => 420, 'cells' => [[
            'content' => attendance_docx_paragraph('No cadets are currently assigned to this platoon.', ['size' => 9, 'align' => 'center']),
            'options' => ['vAlign' => 'center', 'gridSpan' => 8],
        ]]];
    }
    $content .= attendance_docx_table($widths, $tableRows, ['borders' => true, 'borderColor' => '555555', 'borderSize' => 4]);

    $totalCount = count($rows);
    $totalText = 'Total Cadets: ' . $totalCount
        . '   |   Present: ' . $counts['Present']
        . '   |   Late: ' . $counts['Late']
        . '   |   Absent: ' . $counts['Absent']
        . '   |   Excused: ' . $counts['Excused']
        . '   |   Not Recorded: ' . $counts['Not Recorded'];
    if ($counts['Not Scheduled'] > 0) $totalText .= '   |   Not Scheduled: ' . $counts['Not Scheduled'];
    $content .= attendance_docx_paragraph($totalText, ['size' => 9.2, 'bold' => true, 'color' => '182B40', 'before' => 70, 'after' => 75, 'line' => 220]);

    $signatureRows = [[
        'height' => 450,
        'cells' => [
            ['content' => attendance_docx_paragraph('Prepared by: __________________________________________', ['size' => 9.5, 'line' => 220]), 'options' => ['marginLeft' => 80, 'marginRight' => 80, 'marginTop' => 40, 'marginBottom' => 40]],
            ['content' => attendance_docx_paragraph('Checked by: __________________________________________', ['size' => 9.5, 'line' => 220]), 'options' => ['marginLeft' => 80, 'marginRight' => 80, 'marginTop' => 40, 'marginBottom' => 40]],
        ],
    ]];
    $content .= attendance_docx_table([7416, 7416], $signatureRows);

    return $content;
}

function attendance_docx_zip_package($files) {
    $local = '';
    $central = '';
    $offset = 0;
    $count = 0;
    $dosTime = (int)(date('G') << 11) | (int)(date('i') << 5) | (int)floor(((int)date('s')) / 2);
    $dosDate = (int)(((int)date('Y') - 1980) << 9) | (int)(date('n') << 5) | (int)date('j');

    foreach ($files as $name => $data) {
        $name = (string)$name;
        $data = (string)$data;
        $nameLength = strlen($name);
        $size = strlen($data);
        $crc = crc32($data) & 0xFFFFFFFF;
        // Stored (uncompressed) entries are universally supported by DOCX readers.
        $flags = 0x0800; // UTF-8 filenames
        $localHeader = pack('VvvvvvVVVvv', 0x04034B50, 20, $flags, 0, $dosTime, $dosDate, $crc, $size, $size, $nameLength, 0);
        $local .= $localHeader . $name . $data;
        $centralHeader = pack('VvvvvvvVVVvvvvvVV', 0x02014B50, 20, 20, $flags, 0, $dosTime, $dosDate, $crc, $size, $size, $nameLength, 0, 0, 0, 0, 0, $offset);
        $central .= $centralHeader . $name;
        $offset += strlen($localHeader) + $nameLength + $size;
        $count++;
    }
    $centralOffset = strlen($local);
    $centralSize = strlen($central);
    $end = pack('VvvvvVVv', 0x06054B50, 0, 0, $count, $count, $centralSize, $centralOffset, 0);
    return $local . $central . $end;
}

function attendance_export_build_docx($schedule, $groups, $logoPath = null) {
    $logoBytes = ($logoPath && is_file($logoPath)) ? file_get_contents($logoPath) : false;
    $logoAvailable = is_string($logoBytes) && $logoBytes !== '';
    $body = '';
    $pageNumber = 0;
    foreach ($groups as $group) {
        if ($pageNumber > 0) $body .= attendance_docx_page_break();
        $body .= attendance_docx_build_print_page($schedule, $group, $logoAvailable);
        $pageNumber++;
    }
    if ($pageNumber === 0) {
        $body .= attendance_docx_paragraph('No platoons are available for this training formation.', ['size' => 11]);
    }

    // Letter paper in landscape orientation, with compact margins matching the supplied print sheet.
    $section = '<w:sectPr><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>'
        . '<w:pgMar w:top="480" w:right="504" w:bottom="480" w:left="504" w:header="240" w:footer="240" w:gutter="0"/>'
        . '<w:cols w:space="720"/><w:docGrid w:linePitch="360"/></w:sectPr>';

    $documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
        . ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
        . ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'
        . ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'
        . ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        . '<w:body>' . $body . $section . '</w:body></w:document>';

    $stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        . '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:rPrDefault>'
        . '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="220" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
        . '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
        . '</w:styles>';

    $contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        . '<Default Extension="xml" ContentType="application/xml"/>'
        . '<Default Extension="png" ContentType="image/png"/>'
        . '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        . '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        . '</Types>';

    $rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        . '</Relationships>';

    $documentRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        . '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>';
    if ($logoAvailable) {
        $documentRels .= '<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/adssu-rotc-logo-export.png"/>';
    }
    $documentRels .= '</Relationships>';

    $files = [
        '[Content_Types].xml' => $contentTypes,
        '_rels/.rels' => $rootRels,
        'word/document.xml' => $documentXml,
        'word/styles.xml' => $stylesXml,
        'word/_rels/document.xml.rels' => $documentRels,
    ];
    if ($logoAvailable) $files['word/media/adssu-rotc-logo-export.png'] = $logoBytes;
    return attendance_docx_zip_package($files);
}
