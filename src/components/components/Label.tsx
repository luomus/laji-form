import * as React from "react";
import { FieldProps } from "../../types";
import { useContext } from "react";
import ReactContext from "../../ReactContext";
import { OverlayTrigger, Help } from "../components";
import { useBooleanSetter, useIsNarrow } from "../../utils";

type Props = {
	label: string;
	children: React.ReactNode;
	id: string;
	required?: boolean;
	registry?: FieldProps["registry"] | Record<string, never>;
	uiSchema?: any
}

export function Label({label, children, id, required, registry = {}, uiSchema = {}}: Props) {
	const {"ui:help": help, "ui:helpHoverable": helpHoverable, "ui:helpPlacement": helpPlacement, labelComponent} = uiSchema;
	const showHelp = label && help;
	const {Tooltip, Modal} = useContext(ReactContext).theme;

	const tooltipElem = (
		<Tooltip id={id + "-tooltip"}>{help ? (
			<span>
				<strong dangerouslySetInnerHTML={{__html: label}} /><br />
				<span dangerouslySetInnerHTML={{__html: help}} />
			</span>
		): label}</Tooltip>
	);

	const requiredHtml = required
		? registry.formContext?.titleRequiredBig
			? `<span class='title-required-big'>${registry.formContext.translations.Required}</span>`
			: "<span class='text-danger'>*</span>"
		: "";


	const [focused, onHelpFocus, onHelpBlur] = useBooleanSetter(false);

	const onHelpClick = React.useCallback((e) => {
		e.preventDefault();
	}, []);

	const [modalShown, showModal, hideModal] = useBooleanSetter(false);
	const isNarrowWindow = useIsNarrow();

	React.useEffect(() => {
		if (!isNarrowWindow) {
			hideModal();
		}
	}, [isNarrowWindow, hideModal]);


	const LabelComponent = labelComponent || "label";

	const labelElem = (
		<LabelComponent htmlFor={id} aria-describedby={`${id}--help`}>
			<div style={{ whiteSpace: "normal" }}>
				<span dangerouslySetInnerHTML={{__html: label + requiredHtml}} />
				{showHelp
					? isNarrowWindow
						? <Help focusable={true} id={id} onClick={showModal} />
						: <Help focusable={true} id={id} onClick={onHelpClick} onFocus={onHelpFocus} onBlur={onHelpBlur} />
					: null}
			</div>
			{isNarrowWindow && modalShown && (
				<Modal show={true} onHide={hideModal}>
					<Modal.Header closeButton={true}><strong>{label}</strong></Modal.Header>
					<Modal.Body>{<span dangerouslySetInnerHTML={{__html: help}} />}</Modal.Body>
				</Modal>
			)}
			{children}
		</LabelComponent>
	);

	return help && !isNarrowWindow ? <>
		<OverlayTrigger placement={helpPlacement || "right"} overlay={tooltipElem} hoverable={helpHoverable} formContext={registry.formContext} show={focused || undefined} style={{ display: "inline-block" }}>
			{labelElem}
		</OverlayTrigger>
		<div id={`${id}--help`} style={{ display: "none" }}>{ help }</div>
	</> : labelElem;
}
